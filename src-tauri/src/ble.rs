use btleplug::{
    api::{
        AddressType, BDAddr, Central, CentralEvent, CentralState, CharPropFlags, Characteristic,
        Manager as _, Peripheral as _, PeripheralProperties, ScanFilter,
    },
    platform::{Manager, Peripheral, PeripheralId},
};
use futures_util::{stream, Stream, StreamExt};
use serde::Serialize;
use std::{cmp::Ordering, collections::HashSet, future::Future, sync::Arc, time::Duration};
use tokio::{
    sync::{oneshot, Mutex},
    task::JoinHandle,
    time::{sleep, timeout},
};
use uuid::Uuid;

mod notifications;
#[cfg(target_os = "windows")]
mod windows_devices;

const SCAN_TIME: Duration = Duration::from_secs(8);
const OPERATION_TIMEOUT: Duration = Duration::from_secs(10);
const DEVICE_LIMIT: usize = 128;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Error {
    NoAdapter,
    PoweredOff,
    Busy,
    Stale,
    Cancelled,
    Timeout,
    Platform,
    NotReadable,
    NotNotifiable,
    NotificationStreamEnded,
    NotGatt,
    Disconnected,
    Cleanup,
}

async fn operation<T>(work: impl Future<Output = btleplug::Result<T>>) -> Result<T, Error> {
    timeout(OPERATION_TIMEOUT, work)
        .await
        .map_err(|_| Error::Timeout)?
        .map_err(|_| Error::Platform)
}

#[derive(Clone, Serialize)]
pub struct Device {
    id: usize,
    name: Option<String>,
    address: Option<String>,
    random_address: bool,
    company_ids: Vec<u16>,
    windows_only: bool,
    present: bool,
    transport: Transport,
    rssi: Option<i16>,
    services: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Transport {
    Le,
    #[cfg(any(target_os = "windows", test))]
    Classic,
}

fn device_name(properties: &PeripheralProperties) -> Option<String> {
    [
        properties.advertisement_name.as_deref(),
        properties.local_name.as_deref(),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|name| !name.is_empty())
    .map(str::to_owned)
}

impl Device {
    fn from_properties(address: BDAddr, properties: PeripheralProperties) -> Self {
        let mut company_ids: Vec<_> = properties.manufacturer_data.keys().copied().collect();
        company_ids.sort_unstable();
        let mut services: Vec<_> = properties
            .services
            .iter()
            .map(ToString::to_string)
            .collect();
        services.sort_unstable();
        services.dedup();
        Self {
            id: 0,
            name: device_name(&properties),
            address: (address != BDAddr::default()).then(|| address.to_string()),
            random_address: properties.address_type == Some(AddressType::Random),
            company_ids,
            windows_only: false,
            present: true,
            transport: Transport::Le,
            rssi: properties.rssi,
            services,
        }
    }

    fn list_order(&self, other: &Self) -> Ordering {
        other
            .present
            .cmp(&self.present)
            .then(other.rssi.cmp(&self.rssi))
            .then(self.name.is_none().cmp(&other.name.is_none()))
            .then(self.name.cmp(&other.name))
            .then(self.address.cmp(&other.address))
    }
}

#[derive(Serialize)]
pub struct ScanResult {
    devices: Vec<Device>,
    limit_reached: bool,
}

struct Discovery {
    // On Windows the peripherals reference the adapter's manager weakly.
    #[cfg(target_os = "windows")]
    adapter: btleplug::platform::Adapter,
    devices: Vec<(Option<Peripheral>, Device)>,
    limit_reached: bool,
}

type ScanTask = JoinHandle<Result<Discovery, Error>>;

struct Scan {
    id: String,
    cancel: Option<oneshot::Sender<()>>,
    task: Option<ScanTask>,
    result: Option<Result<(), Error>>,
}

#[derive(Serialize)]
pub struct GattCharacteristic {
    id: usize,
    uuid: String,
    readable: bool,
    notifiable: bool,
}

#[derive(Serialize)]
pub struct GattService {
    uuid: String,
    characteristics: Vec<GattCharacteristic>,
}

#[derive(Serialize)]
pub struct Connection {
    session: String,
    device: Device,
    services: Vec<GattService>,
}

struct Session {
    id: String,
    peripheral: Peripheral,
    characteristics: Vec<Characteristic>,
    notifications: Option<NotificationStream>,
    ready: bool,
}

struct NotificationStream {
    inbox: Arc<parking_lot::Mutex<notifications::Inbox>>,
    task: JoinHandle<()>,
}

impl NotificationStream {
    async fn stop(self) {
        self.task.abort();
        let _ = self.task.await;
    }
}

#[derive(Default, Serialize)]
pub struct NotificationBatch {
    events: Vec<notifications::Notification>,
    stream_ended: bool,
}

#[derive(Default)]
struct State {
    scan: Option<Scan>,
    discovery: Option<(String, Discovery)>,
    session: Option<Session>,
}

#[derive(Default)]
pub struct Ble(Mutex<State>);

async fn collect_advertisements(
    mut events: impl Stream<Item = CentralEvent> + Unpin,
    mut cancel: oneshot::Receiver<()>,
) -> Result<(HashSet<PeripheralId>, bool), Error> {
    let mut seen = HashSet::new();
    let mut limit_reached = false;
    let deadline = sleep(SCAN_TIME);
    tokio::pin!(deadline);
    loop {
        let event = tokio::select! {
            biased;
            _ = &mut cancel => return Err(Error::Cancelled),
            _ = &mut deadline => break,
            event = events.next() => event.ok_or(Error::Platform)?,
        };
        let id = match event {
            // BlueZ sends cached DeviceDiscovered/ServicesAdvertisement events on subscription.
            CentralEvent::DeviceDiscovered(id) if !cfg!(target_os = "linux") => id,
            CentralEvent::DeviceUpdated(id)
            | CentralEvent::RssiUpdate { id, .. }
            | CentralEvent::ManufacturerDataAdvertisement { id, .. }
            | CentralEvent::ServiceDataAdvertisement { id, .. } => id,
            CentralEvent::StateUpdate(CentralState::PoweredOff) => return Err(Error::PoweredOff),
            _ => continue,
        };
        if seen.len() < DEVICE_LIMIT {
            seen.insert(id);
        } else if !seen.contains(&id) {
            limit_reached = true;
        }
    }
    Ok((seen, limit_reached))
}

async fn discover(mut cancel: oneshot::Receiver<()>) -> Result<Discovery, Error> {
    let manager = operation(Manager::new()).await?;
    let adapters = operation(manager.adapters()).await?;
    let mut adapter = None;
    let mut powered_off = false;
    for candidate in adapters {
        match operation(candidate.adapter_state()).await? {
            CentralState::PoweredOn => {
                adapter = Some(candidate);
                break;
            }
            CentralState::Unknown => {
                adapter.get_or_insert(candidate);
            }
            CentralState::PoweredOff => powered_off = true,
        }
    }
    let adapter = adapter.ok_or(if powered_off {
        Error::PoweredOff
    } else {
        Error::NoAdapter
    })?;
    let events = operation(adapter.events()).await?;
    if cancel.try_recv().is_ok() {
        return Err(Error::Cancelled);
    }
    #[cfg(target_os = "windows")]
    let windows_devices = [Transport::Le, Transport::Classic].map(|transport| {
        windows_devices::WindowsDevices::start(transport)
            .inspect_err(|error| {
                log::debug!(
                    "Bluetooth device enumeration could not start: {}",
                    error.code()
                )
            })
            .ok()
    });
    if let Err(error) = operation(adapter.start_scan(ScanFilter::default())).await {
        // The platform may have started discovery before reporting a failure.
        let _ = operation(adapter.stop_scan()).await;
        return Err(error);
    }
    let discovered = collect_advertisements(events, cancel).await;
    let stop = operation(adapter.stop_scan()).await;
    if matches!(discovered, Err(Error::Cancelled)) {
        stop?;
    }
    let (seen, limit_reached) = discovered?;
    stop?;

    let scan_adapter = &adapter;
    let mut devices = operation(async {
        Ok(stream::iter(seen)
            .map(|id| async move {
                let peripheral = scan_adapter.peripheral(&id).await.ok()?;
                let properties = peripheral
                    .properties()
                    .await
                    .ok()
                    .flatten()
                    .unwrap_or_default();
                let device = Device::from_properties(peripheral.address(), properties);
                Some((Some(peripheral), device))
            })
            .buffer_unordered(8)
            .filter_map(std::future::ready)
            .collect::<Vec<_>>()
            .await)
    })
    .await?;
    #[cfg(target_os = "windows")]
    {
        let [mut le, mut classic] = windows_devices.map(|watcher| {
            watcher
                .map(|watcher| watcher.snapshot())
                .unwrap_or_default()
        });
        for (peripheral, device) in &mut devices {
            let address = peripheral.as_ref().unwrap().address();
            let le_endpoint = le.remove(&address);
            let classic_endpoint = classic.remove(&address);
            if device.name.is_none() {
                device.name = le_endpoint.and_then(|endpoint| endpoint.name).or_else(|| {
                    if device.random_address {
                        None
                    } else {
                        classic_endpoint.and_then(|endpoint| endpoint.name)
                    }
                });
            }
        }
        for (address, mut endpoint) in le {
            if let Some(other) = classic.remove(&address) {
                endpoint.present |= other.present;
                endpoint.paired |= other.paired;
                endpoint.name = endpoint.name.or(other.name);
            }
            if endpoint.present || endpoint.paired {
                let mut device = Device::from_properties(address, PeripheralProperties::default());
                device.name = endpoint.name;
                device.windows_only = true;
                device.present = endpoint.present;
                devices.push((None, device));
            }
        }
        for (address, endpoint) in classic {
            if endpoint.present || endpoint.paired {
                let mut device = Device::from_properties(address, PeripheralProperties::default());
                device.name = endpoint.name;
                device.windows_only = true;
                device.present = endpoint.present;
                device.transport = Transport::Classic;
                devices.push((None, device));
            }
        }
    }
    devices.sort_by(|left, right| left.1.list_order(&right.1));
    let limit_reached = limit_reached || devices.len() > DEVICE_LIMIT;
    devices.truncate(DEVICE_LIMIT);
    for (index, (_, device)) in devices.iter_mut().enumerate() {
        device.id = index;
    }
    Ok(Discovery {
        #[cfg(target_os = "windows")]
        adapter,
        devices,
        limit_reached,
    })
}

impl State {
    async fn release_session(&mut self) -> Result<(), Error> {
        if let Some(session) = &self.session {
            let device = &session.peripheral;
            if operation(device.disconnect()).await.is_err()
                && operation(device.is_connected()).await != Ok(false)
            {
                return Err(Error::Cleanup);
            }
            if let Some(stream) = self
                .session
                .take()
                .and_then(|session| session.notifications)
            {
                stream.stop().await;
            }
        }
        Ok(())
    }

    async fn ensure_idle(&mut self) -> Result<(), Error> {
        if self.session.as_ref().is_some_and(|session| session.ready) {
            return Err(Error::Busy);
        }
        self.release_session().await
    }
}

impl Ble {
    pub async fn shutdown(&self) {
        let mut state = self.0.lock().await;
        if let Some(scan) = state.scan.as_mut() {
            if let Some(cancel) = scan.cancel.take() {
                let _ = cancel.send(());
            }
            if let Some(task) = scan.task.take() {
                let _ = task.await;
            }
        }
        if state.release_session().await.is_err() {
            if let Some(stream) = state
                .session
                .take()
                .and_then(|session| session.notifications)
            {
                stream.stop().await;
            }
        }
        state.scan = None;
        state.discovery = None;
    }
}

#[tauri::command]
pub async fn ble_start_scan(ble: tauri::State<'_, Ble>) -> Result<String, Error> {
    let mut state = ble.0.lock().await;
    state.ensure_idle().await?;
    if state
        .scan
        .as_ref()
        .and_then(|scan| scan.task.as_ref())
        .is_some_and(|task| !task.is_finished())
    {
        return Err(Error::Busy);
    }
    let id = Uuid::new_v4().to_string();
    let (cancel, receiver) = oneshot::channel();
    state.scan = Some(Scan {
        id: id.clone(),
        cancel: Some(cancel),
        task: Some(tokio::spawn(discover(receiver))),
        result: None,
    });
    Ok(id)
}

#[tauri::command]
pub async fn ble_scan_status(
    ble: tauri::State<'_, Ble>,
    scan_id: String,
) -> Result<Option<ScanResult>, Error> {
    let mut state = ble.0.lock().await;
    let State {
        scan, discovery, ..
    } = &mut *state;
    let scan = scan
        .as_mut()
        .filter(|scan| scan.id == scan_id)
        .ok_or(Error::Stale)?;
    if scan.task.as_ref().is_some_and(JoinHandle::is_finished) {
        let result = scan
            .task
            .take()
            .unwrap()
            .await
            .unwrap_or(Err(Error::Platform));
        scan.result = Some(result.map(|result| *discovery = Some((scan_id, result))));
        scan.cancel = None;
    }
    match scan.result {
        Some(Ok(())) => {
            let (_, result) = discovery.as_ref().ok_or(Error::Stale)?;
            Ok(Some(ScanResult {
                devices: result
                    .devices
                    .iter()
                    .map(|(_, device)| device.clone())
                    .collect(),
                limit_reached: result.limit_reached,
            }))
        }
        Some(Err(error)) => Err(error),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn ble_cancel_scan(ble: tauri::State<'_, Ble>, scan_id: String) -> Result<(), Error> {
    let mut state = ble.0.lock().await;
    let scan = state
        .scan
        .as_mut()
        .filter(|scan| scan.id == scan_id)
        .ok_or(Error::Stale)?;
    if let Some(cancel) = scan.cancel.take() {
        let _ = cancel.send(());
    }
    Ok(())
}

#[tauri::command]
pub async fn ble_connect(
    ble: tauri::State<'_, Ble>,
    scan_id: String,
    device_id: usize,
) -> Result<Connection, Error> {
    let mut state = ble.0.lock().await;
    if state
        .scan
        .as_ref()
        .is_some_and(|scan| scan.result.is_none())
    {
        return Err(Error::Busy);
    }
    state.ensure_idle().await?;
    let discovery = state
        .discovery
        .as_ref()
        .filter(|(id, _)| *id == scan_id)
        .map(|(_, discovery)| discovery)
        .ok_or(Error::Stale)?;
    let (peripheral, mut device) = discovery
        .devices
        .get(device_id)
        .cloned()
        .ok_or(Error::Stale)?;
    if device.transport != Transport::Le {
        return Err(Error::NotGatt);
    }
    let peripheral = match peripheral {
        Some(peripheral) => peripheral,
        #[cfg(target_os = "windows")]
        None => {
            let address = device
                .address
                .as_deref()
                .and_then(|address| address.parse::<BDAddr>().ok())
                .ok_or(Error::Stale)?;
            // WinRT registers this handle on demand for LE endpoints found by the system.
            operation(discovery.adapter.add_peripheral(&address.into())).await?
        }
        #[cfg(not(target_os = "windows"))]
        None => return Err(Error::Stale),
    };
    let session_id = Uuid::new_v4().to_string();
    state.session = Some(Session {
        id: session_id.clone(),
        peripheral: peripheral.clone(),
        characteristics: Vec::new(),
        notifications: None,
        ready: false,
    });
    if let Err(error) = operation(async {
        peripheral.connect().await?;
        peripheral.discover_services().await?;
        Ok(())
    })
    .await
    {
        state.release_session().await?;
        return Err(error);
    }

    if device.name.is_none() {
        // Some backends learn the OS name only after establishing a connection.
        if let Ok(Ok(Some(properties))) =
            timeout(Duration::from_secs(1), peripheral.properties()).await
        {
            device.name = device_name(&properties);
            if let Some(name) = &device.name {
                if let Some((_, discovery)) = state.discovery.as_mut() {
                    discovery.devices[device_id].1.name = Some(name.clone());
                }
            }
        }
    }

    let session = state.session.as_mut().unwrap();
    let discovered_services = peripheral.services();
    session.characteristics = discovered_services
        .iter()
        .flat_map(|service| service.characteristics.iter().cloned())
        .collect();
    let mut ids = 0..;
    let services = discovered_services
        .into_iter()
        .map(|service| GattService {
            uuid: service.uuid.to_string(),
            characteristics: service
                .characteristics
                .into_iter()
                .map(|characteristic| GattCharacteristic {
                    id: ids.next().unwrap(),
                    uuid: characteristic.uuid.to_string(),
                    readable: characteristic.properties.contains(CharPropFlags::READ),
                    notifiable: notifications::supports(&session.characteristics, &characteristic),
                })
                .collect(),
        })
        .collect();
    session.ready = true;
    Ok(Connection {
        session: session_id,
        device,
        services,
    })
}

#[tauri::command]
pub async fn ble_connected(ble: tauri::State<'_, Ble>, session_id: String) -> Result<bool, Error> {
    let mut state = ble.0.lock().await;
    let session = state
        .session
        .as_ref()
        .filter(|session| session.ready && session.id == session_id)
        .ok_or(Error::Stale)?;
    if operation(session.peripheral.is_connected()).await? {
        return Ok(true);
    }
    state.release_session().await?;
    Ok(false)
}

#[tauri::command]
pub async fn ble_disconnect(ble: tauri::State<'_, Ble>, session_id: String) -> Result<(), Error> {
    let mut state = ble.0.lock().await;
    if !state
        .session
        .as_ref()
        .is_some_and(|session| session.id == session_id)
    {
        return Err(Error::Stale);
    }
    state.release_session().await
}

#[tauri::command]
pub async fn ble_read(
    ble: tauri::State<'_, Ble>,
    session_id: String,
    characteristic_id: usize,
) -> Result<Vec<u8>, Error> {
    let state = ble.0.lock().await;
    let session = state
        .session
        .as_ref()
        .filter(|session| session.ready && session.id == session_id)
        .ok_or(Error::Stale)?;
    let characteristic = session
        .characteristics
        .get(characteristic_id)
        .ok_or(Error::Stale)?;
    if !characteristic.properties.contains(CharPropFlags::READ) {
        return Err(Error::NotReadable);
    }
    if !operation(session.peripheral.is_connected()).await? {
        return Err(Error::Disconnected);
    }
    operation(session.peripheral.read(characteristic)).await
}

#[tauri::command]
pub async fn ble_set_notifications(
    ble: tauri::State<'_, Ble>,
    session_id: String,
    characteristic_id: usize,
    enabled: bool,
) -> Result<(), Error> {
    let mut state = ble.0.lock().await;
    let session = state
        .session
        .as_mut()
        .filter(|session| session.ready && session.id == session_id)
        .ok_or(Error::Stale)?;
    let characteristic = session
        .characteristics
        .get(characteristic_id)
        .ok_or(Error::Stale)?;
    if !notifications::supports(&session.characteristics, characteristic) {
        return Err(Error::NotNotifiable);
    }
    if session.notifications.is_none() {
        if !enabled {
            return Ok(());
        }
        let mut events = operation(session.peripheral.notifications()).await?;
        let inbox = Arc::new(parking_lot::Mutex::new(notifications::Inbox::default()));
        let receiver = inbox.clone();
        let task = tokio::spawn(async move {
            while let Some(event) = events.next().await {
                receiver.lock().push(event);
            }
        });
        session.notifications = Some(NotificationStream { inbox, task });
    }
    let stream = session.notifications.as_ref().unwrap();
    if enabled && stream.task.is_finished() {
        return Err(Error::NotificationStreamEnded);
    }
    if stream.inbox.lock().is_active(characteristic) == enabled {
        return Ok(());
    }

    let result = if enabled {
        // Route the first value even if it arrives before the peripheral acknowledges the CCCD write.
        stream.inbox.lock().add(characteristic, characteristic_id);
        operation(session.peripheral.subscribe(characteristic)).await
    } else {
        let result = operation(session.peripheral.unsubscribe(characteristic)).await;
        if result.is_ok() {
            stream.inbox.lock().remove(characteristic);
        }
        result
    };
    if let Err(error) = result {
        // The remote subscription state may have changed before an error or timeout.
        session.ready = false;
        if let Some(stream) = session.notifications.take() {
            stream.stop().await;
        }
        state.release_session().await?;
        return Err(error);
    }
    Ok(())
}

#[tauri::command]
pub async fn ble_notifications(
    ble: tauri::State<'_, Ble>,
    session_id: String,
    after_sequence: u64,
) -> Result<NotificationBatch, Error> {
    let state = ble.0.lock().await;
    let session = state
        .session
        .as_ref()
        .filter(|session| session.ready && session.id == session_id)
        .ok_or(Error::Stale)?;
    Ok(match &session.notifications {
        Some(stream) => NotificationBatch {
            stream_ended: stream.task.is_finished(),
            events: stream.inbox.lock().after(after_sequence),
        },
        None => NotificationBatch::default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_advertised_name_falls_back_to_the_system_name() {
        let mut properties = PeripheralProperties {
            advertisement_name: Some("  ".into()),
            local_name: Some(" Bench ESP ".into()),
            ..PeripheralProperties::default()
        };
        assert_eq!(device_name(&properties).as_deref(), Some("Bench ESP"));
        properties.advertisement_name = Some("Advertised name".into());
        assert_eq!(device_name(&properties).as_deref(), Some("Advertised name"));
    }

    #[test]
    fn unnamed_devices_keep_observed_address_and_company_identifiers() {
        let properties = PeripheralProperties {
            address_type: Some(AddressType::Random),
            manufacturer_data: [(0x004c, vec![1]), (0x0006, vec![2])].into(),
            ..PeripheralProperties::default()
        };
        let device = Device::from_properties("C3:01:23:45:67:89".parse().unwrap(), properties);
        assert!(device.name.is_none());
        assert_eq!(device.address.as_deref(), Some("C3:01:23:45:67:89"));
        assert_eq!(device.company_ids, [0x0006, 0x004c]);
        assert!(device.random_address);
        assert!(
            Device::from_properties(BDAddr::default(), PeripheralProperties::default())
                .address
                .is_none()
        );
    }

    #[test]
    fn detected_devices_precede_saved_devices_regardless_of_name() {
        let mut saved = Device::from_properties(BDAddr::default(), PeripheralProperties::default());
        saved.name = Some("A saved sensor".into());
        saved.present = false;
        saved.windows_only = true;

        let mut classic = saved.clone();
        classic.name = Some("A nearby phone".into());
        classic.present = true;
        classic.transport = Transport::Classic;

        let mut weak = Device::from_properties(BDAddr::default(), PeripheralProperties::default());
        weak.rssi = Some(-90);
        let mut strong = weak.clone();
        strong.rssi = Some(-45);
        let mut devices = [saved, weak, classic, strong];
        devices.sort_by(Device::list_order);

        assert_eq!(devices[0].rssi, Some(-45));
        assert_eq!(devices[1].rssi, Some(-90));
        assert!(devices[2].present && devices[2].transport == Transport::Classic);
        assert!(!devices[3].present);
    }

    #[tokio::test(start_paused = true)]
    async fn scanning_has_a_deadline_even_without_events() {
        let (_sender, cancel) = oneshot::channel();
        let start = tokio::time::Instant::now();
        let (devices, limit) = collect_advertisements(stream::pending(), cancel)
            .await
            .unwrap();
        assert_eq!(start.elapsed(), SCAN_TIME);
        assert!(devices.is_empty() && !limit);
    }

    #[tokio::test(start_paused = true)]
    async fn cancel_finishes_collection_without_waiting_for_the_deadline() {
        let (sender, cancel) = oneshot::channel();
        sender.send(()).unwrap();
        let start = tokio::time::Instant::now();
        let result = collect_advertisements(stream::pending(), cancel).await;
        assert!(start.elapsed() < SCAN_TIME);
        assert!(matches!(result, Err(Error::Cancelled)));
    }

    #[cfg(target_os = "windows")]
    #[tokio::test]
    #[ignore = "requires a Windows Bluetooth adapter and at least one visible or known BLE device with a name"]
    async fn native_discovery_includes_windows_names_without_duplicate_addresses() {
        let (_sender, cancel) = oneshot::channel();
        let discovery = discover(cancel).await.unwrap();
        let mut addresses = HashSet::new();
        let mut named = 0;
        let mut windows_only = 0;
        let mut classic = 0;
        let mut saved = 0;
        for (_, device) in &discovery.devices {
            if let Some(address) = &device.address {
                assert!(addresses.insert(address), "duplicate address in discovery");
            }
            named += usize::from(device.name.is_some());
            if device.windows_only {
                assert!(device.address.is_some());
                windows_only += 1;
            }
            classic += usize::from(device.transport == Transport::Classic);
            saved += usize::from(!device.present);
        }
        assert!(discovery
            .devices
            .windows(2)
            .all(|pair| pair[0].1.present || !pair[1].1.present));
        println!(
            "Bluetooth entries: {}; named: {named}; Windows-only: {windows_only}; Classic: {classic}; saved only: {saved}",
            discovery.devices.len()
        );
        assert!(named > 0);
    }
}
