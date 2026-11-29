use btleplug::api::BDAddr;
use parking_lot::Mutex;
use std::{collections::HashMap, sync::Arc};
use windows::{
    core::{Interface, HSTRING},
    Devices::Enumeration::{
        DeviceInformation, DeviceInformationKind, DeviceInformationUpdate, DeviceWatcher,
        DeviceWatcherStatus,
    },
    Foundation::{
        Collections::IIterable, EventRegistrationToken, IPropertyValue, TypedEventHandler,
    },
};

const ADDRESS: &str = "System.Devices.Aep.DeviceAddress";
const CONNECTED: &str = "System.Devices.Aep.IsConnected";
const PRESENT: &str = "System.Devices.Aep.IsPresent";
const MAX_ENDPOINTS: usize = 512;
const LE_ENDPOINTS: &str =
    r#"System.Devices.Aep.ProtocolId:="{bb7bb05e-5972-42b5-94fc-76eaa7084d49}""#;
const CLASSIC_ENDPOINTS: &str =
    r#"System.Devices.Aep.ProtocolId:="{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}""#;

use super::Transport;

pub(super) struct Endpoint {
    pub(super) name: Option<String>,
    pub(super) present: bool,
    pub(super) paired: bool,
}

pub(super) struct WindowsDevices {
    watcher: DeviceWatcher,
    endpoints: Arc<Mutex<HashMap<HSTRING, DeviceInformation>>>,
    added: Option<EventRegistrationToken>,
    updated: Option<EventRegistrationToken>,
    removed: Option<EventRegistrationToken>,
}

fn address_key(value: &str) -> Option<BDAddr> {
    let digits: String = value
        .trim()
        .chars()
        .filter(|ch| *ch != ':' && *ch != '-')
        .collect();
    if digits.len() != 12 || !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    digits
        .parse::<BDAddr>()
        .ok()
        .filter(|address| *address != BDAddr::default())
}

impl WindowsDevices {
    pub(super) fn start(transport: Transport) -> windows::core::Result<Self> {
        let selector = match transport {
            Transport::Le => LE_ENDPOINTS,
            Transport::Classic => CLASSIC_ENDPOINTS,
        };
        let properties =
            IIterable::<HSTRING>::try_from(vec![ADDRESS.into(), CONNECTED.into(), PRESENT.into()])?;
        let watcher = DeviceInformation::CreateWatcherWithKindAqsFilterAndAdditionalProperties(
            &selector.into(),
            &properties,
            DeviceInformationKind::AssociationEndpoint,
        )?;
        let mut devices = Self {
            watcher,
            endpoints: Arc::new(Mutex::new(HashMap::new())),
            added: None,
            updated: None,
            removed: None,
        };
        let found = devices.endpoints.clone();
        devices.added = Some(devices.watcher.Added(&TypedEventHandler::<
            DeviceWatcher,
            DeviceInformation,
        >::new(move |_, info| {
            if let Some(info) = info {
                let id = info.Id()?;
                let mut found = found.lock();
                if found.len() < MAX_ENDPOINTS || found.contains_key(&id) {
                    found.insert(id, info.clone());
                }
            }
            Ok(())
        }))?);
        let found = devices.endpoints.clone();
        devices.updated = Some(devices.watcher.Updated(&TypedEventHandler::<
            DeviceWatcher,
            DeviceInformationUpdate,
        >::new(move |_, update| {
            if let Some(update) = update {
                if let Some(info) = found.lock().get(&update.Id()?) {
                    info.Update(update)?;
                }
            }
            Ok(())
        }))?);
        let found = devices.endpoints.clone();
        devices.removed = Some(devices.watcher.Removed(&TypedEventHandler::<
            DeviceWatcher,
            DeviceInformationUpdate,
        >::new(move |_, removed| {
            if let Some(removed) = removed {
                found.lock().remove(&removed.Id()?);
            }
            Ok(())
        }))?);
        devices.watcher.Start()?;
        Ok(devices)
    }

    pub(super) fn snapshot(&self) -> HashMap<BDAddr, Endpoint> {
        let mut by_address = HashMap::<BDAddr, Endpoint>::new();
        for (address, endpoint) in self.endpoints.lock().values().filter_map(|info| {
            let properties = info.Properties().ok()?;
            let address = properties
                .Lookup(&ADDRESS.into())
                .ok()?
                .cast::<IPropertyValue>()
                .ok()?
                .GetString()
                .ok()?;
            let address = address_key(&address.to_string_lossy())?;
            let name = info.Name().ok().and_then(|name| {
                let name = name.to_string_lossy().trim().to_owned();
                (!name.is_empty() && address_key(&name).is_none()).then_some(name)
            });
            let flag = |key: &str| {
                properties
                    .Lookup(&key.into())
                    .ok()
                    .and_then(|value| value.cast::<IPropertyValue>().ok())
                    .and_then(|value| value.GetBoolean().ok())
                    .unwrap_or(false)
            };
            let paired = info
                .Pairing()
                .ok()
                .and_then(|pairing| pairing.IsPaired().ok())
                .unwrap_or(false);
            Some((
                address,
                Endpoint {
                    name,
                    present: flag(CONNECTED) || flag(PRESENT),
                    paired,
                },
            ))
        }) {
            match by_address.entry(address) {
                std::collections::hash_map::Entry::Vacant(entry) => {
                    entry.insert(endpoint);
                }
                std::collections::hash_map::Entry::Occupied(mut entry) => {
                    let current = entry.get_mut();
                    if current.name.is_none()
                        || (endpoint.present && !current.present && endpoint.name.is_some())
                    {
                        current.name = endpoint.name;
                    }
                    current.present |= endpoint.present;
                    current.paired |= endpoint.paired;
                }
            }
        }
        by_address
    }
}

impl Drop for WindowsDevices {
    fn drop(&mut self) {
        if matches!(
            self.watcher.Status(),
            Ok(DeviceWatcherStatus::Started | DeviceWatcherStatus::EnumerationCompleted)
        ) {
            let _ = self.watcher.Stop();
        }
        if let Some(token) = self.added {
            let _ = self.watcher.RemoveAdded(token);
        }
        if let Some(token) = self.updated {
            let _ = self.watcher.RemoveUpdated(token);
        }
        if let Some(token) = self.removed {
            let _ = self.watcher.RemoveRemoved(token);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::address_key;

    #[test]
    fn addresses_match_regardless_of_windows_address_format() {
        let expected = address_key("C3:11:22:33:44:55");
        assert!(expected.is_some());
        assert_eq!(address_key("c3-11-22-33-44-55"), expected);
        assert_eq!(address_key("c31122334455"), expected);
        assert_eq!(address_key("00:00:00:00:00:00"), None);
        assert_eq!(address_key("Bluetooth LE"), None);
    }
}
