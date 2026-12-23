#[cfg(windows)]
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, Networks, RefreshKind, System};
use tauri::{Emitter, Manager};

#[cfg(windows)]
#[allow(non_camel_case_types)]
#[derive(Deserialize, Debug)]
#[serde(rename_all = "PascalCase")]
struct Win32_VideoController {
    name: String,
}

#[cfg(windows)]
#[allow(non_camel_case_types)]
#[derive(Deserialize, Debug)]
#[serde(rename_all = "PascalCase")]
struct Win32_PhysicalMemory {
    speed: u32,
    smbios_memory_type: u32,
}

#[cfg(windows)]
#[allow(non_camel_case_types)]
#[derive(Deserialize, Debug)]
#[serde(rename_all = "PascalCase")]
struct Win32_NetworkAdapter {
    name: String,
    net_connection_status: Option<u16>,
}

pub struct SerialState {
    pub session: Arc<Mutex<serial_session::SerialSession>>,
    pub failures: std::sync::mpsc::Sender<serial_session::SessionFailure>,
    pub cleanup_worker: Mutex<Option<thread::JoinHandle<()>>>,
    pub recording: Arc<Mutex<serial_recording::SerialRecording>>,
    pub tx_count: Arc<std::sync::atomic::AtomicU64>,
    pub rx_count: Arc<std::sync::atomic::AtomicU64>,
    /// Reopen a lost monitor port (frontend setting, on by default).
    pub auto_reconnect: Arc<std::sync::atomic::AtomicBool>,
}

mod serial_session;
mod serial_bridge;
mod virtual_ports;
mod mqtt_session;
mod serial_recording;
mod bench_capture;
mod ble;
mod hardware;
mod power;

mod commands {
    pub mod mqtt_transport;
    pub mod serial_cmd;
    pub mod file_cmd;
    pub mod mqtt_cmd;
}
use commands::mqtt_cmd;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let (failures, failure_receiver) = std::sync::mpsc::channel();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .manage(SerialState {
            session: Arc::new(Mutex::new(serial_session::SerialSession::default())),
            failures,
            cleanup_worker: Mutex::new(None),
            recording: Arc::new(Mutex::new(serial_recording::SerialRecording::default())),
            tx_count: Arc::new(std::sync::atomic::AtomicU64::new(0)),
            rx_count: Arc::new(std::sync::atomic::AtomicU64::new(0)),
            auto_reconnect: Arc::new(std::sync::atomic::AtomicBool::new(true)),
        })
        .manage(mqtt_cmd::MqttState::default()) // <--- INICIALIZA O ESTADO MQTT
        .manage(bench_capture::Capture::default())
        .manage(ble::Ble::default())
        .manage(serial_bridge::Bridge::default())

        .setup(move |app| {
            let mqtt_notifier = app.handle().clone();
            let mqtt_capture = app.state::<bench_capture::Capture>().inner().clone();
            app.state::<mqtt_cmd::MqttState>().service.set_notifier(move |notice| {
                match notice {
                    mqtt_session::Notice::State(snapshot) => { let _ = mqtt_notifier.emit("mqtt-state", snapshot); }
                    mqtt_session::Notice::Message(message) => {
                        mqtt_capture.mqtt(&message);
                        let _ = mqtt_notifier.emit("mqtt-message", message);
                    }
                }
            });
            let state = app.state::<SerialState>();
            let session = state.session.clone();
            let notifier = app.handle().clone();
            let supervisor = serial_session::spawn_failure_supervisor_with(session, failure_receiver, move |session, snapshot| {
                let port = session.config.as_ref().map(|config| config.port_name.clone());
                if let Some(error) = &snapshot.error {
                    let _ = notifier.emit("connection-lost", error);
                    commands::serial_cmd::note_connection_lost(&notifier, port.as_deref(), error);
                }
                let _ = notifier.emit("serial-connection-state", snapshot);
                if commands::serial_cmd::start_reconnect(&notifier, session) {
                    let _ = notifier.emit("serial-connection-state", session.snapshot());
                }
            })?;
            *state.cleanup_worker.lock().unwrap() = Some(supervisor);
            #[cfg(debug_assertions)]
            { if let Some(w) = app.get_webview_window("main") { w.open_devtools(); } }

            let handle_sys = app.handle().clone();
            thread::spawn(move || {
                let mut gpus = hardware::graphics_adapters(Vec::new());
                let mut ram_details = "Unknown".to_string();
                let mut ram_speed = 0;
                let mut npu_name = "None".to_string();
                let mut net_adapter_name = "Ethernet/WiFi".to_string();
                let mut bt_detected = false;
                let mut last_power_refresh = Instant::now();
                let mut power_status = power::read_status();

                #[cfg(target_os = "windows")]
                {
                    use wmi::{COMLibrary, WMIConnection, Variant};
                    if let Ok(com) = COMLibrary::new() {
                        if let Ok(wmi) = WMIConnection::new(com) {
                            // GPU
                            if let Ok(res) = wmi.query::<Win32_VideoController>() {
                                gpus = hardware::merge_names(gpus, res.into_iter().map(|gpu| gpu.name).collect());
                            }
                            // RAM
                            if let Ok(res) = wmi.query::<Win32_PhysicalMemory>() {
                                if let Some(ram) = res.first() {
                                    ram_speed = ram.speed;
                                    let t = match ram.smbios_memory_type {
                                        20..=25 => "DDR3", 26 => "DDR4", 30 => "DDR5", 34 => "LPDDR5", _ => "DDR"
                                    };
                                    ram_details = format!("{} ({} Slots)", t, res.len());
                                }
                            }
                            // NPU
                            let q_npu = "SELECT Name FROM Win32_PnPEntity WHERE Status = 'OK' AND (PNPClass = 'ComputeAccelerator' OR Name LIKE '%AI Boost%' OR Name LIKE '%Neural%' OR Name LIKE '%NPU%' OR Name LIKE '%IPU%' OR Name LIKE '%Ryzen AI%')";
                            if let Ok(res) = wmi.raw_query::<HashMap<String, Variant>>(q_npu) {
                                for item in res {
                                    if let Some(Variant::String(s)) = item.get("Name") {
                                        if hardware::recognized_npu(s) { npu_name = s.clone(); break; }
                                    }
                                }
                            }
                            // NETWORK ADAPTER
                            if let Ok(res) = wmi.query::<Win32_NetworkAdapter>() {
                                for adapter in res {
                                    if let Some(status) = adapter.net_connection_status {
                                        if status == 2 { // 2 = Connected
                                            net_adapter_name = adapter.name.clone();
                                            break;
                                        }
                                    }
                                }
                            }
                            // BLUETOOTH
                            let q_bt = "SELECT Name FROM Win32_PnPEntity WHERE Name LIKE '%Bluetooth%'";
                            if let Ok(res) = wmi.raw_query::<HashMap<String, Variant>>(q_bt) {
                                if !res.is_empty() { bt_detected = true; }
                            }
                        }
                    }
                }

                let mut sys = System::new_with_specifics(
                    RefreshKind::new()
                        .with_cpu(CpuRefreshKind::everything())
                        .with_memory(MemoryRefreshKind::everything())
                );

                let mut networks = Networks::new();
                let mut network_counters = HashMap::new();
                let mut network_traffic = Vec::new();
                let mut last_network_sample: Option<Instant> = None;
                loop {
                    sys.refresh_cpu_all();
                    sys.refresh_memory();
                    if last_network_sample.is_none_or(|last| last.elapsed() >= Duration::from_secs(1)) {
                        networks.refresh_list();
                        let now = Instant::now();
                        let elapsed = last_network_sample.map_or(Duration::ZERO, |last| now - last);
                        network_traffic = hardware::network_traffic(&networks, &mut network_counters, elapsed);
                        last_network_sample = Some(now);
                    }

                    // CPU Stats
                    let cpus = sys.cpus();
                    let mut avg_freq = 0;
                    if !cpus.is_empty() {
                        let sum: u64 = cpus.iter().map(|c| c.frequency()).sum();
                        avg_freq = sum / cpus.len() as u64;
                    }
                    let cpu_brand = if !cpus.is_empty() { cpus[0].brand().to_string() } else { "".to_string() };
                    let cpu_vendor = if !cpus.is_empty() { cpus[0].vendor_id().to_string() } else { "".to_string() };

                    if last_power_refresh.elapsed() >= Duration::from_secs(2) {
                        last_power_refresh = Instant::now();
                        power_status = power::read_status();
                    }

                    let payload = serde_json::json!({
                        "cpu_load": sys.global_cpu_usage(),
                        "mem_used": sys.used_memory(),
                        "mem_total": sys.total_memory(),
                        "cpu_freq": avg_freq,
                        "cpu_brand": cpu_brand,
                        "cpu_vendor": cpu_vendor,
                        "cores_phys": sys.physical_core_count().unwrap_or(0),
                        "cores_log": cpus.len(),
                        "gpu_name": gpus.first().map(|gpu| gpu.name.as_str()).unwrap_or(""),
                        "gpus": gpus,
                        "ram_details": ram_details,
                        "ram_speed": ram_speed,
                        "npu_name": npu_name,
                        "power": power_status,
                        "net_name": net_adapter_name,
                        "net_interfaces": network_traffic,
                        "bt_detected": bt_detected
                    });

                    let _ = handle_sys.emit("system-stats", payload);
                    thread::sleep(Duration::from_millis(500));
                }
            });

            let handle_ports = app.handle().clone();
            thread::spawn(move || {
                let mut last_count = 0;
                let mut last_names: Vec<String> = Vec::new();
                loop {
                    if let Ok(ports) = serialhub_core::list_ports() {
                        let names: Vec<String> = ports.iter().map(|p| p.port_name.clone()).collect();
                        if ports.len() != last_count || names != last_names {
                            let _ = handle_ports.emit("ports-changed", ());
                            last_count = ports.len();
                            last_names = names;
                        }
                    }
                    thread::sleep(Duration::from_secs(3));
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bench_capture::bench_capture_status,
            bench_capture::read_bench_summary,
            bench_capture::start_bench_capture,
            bench_capture::stop_bench_capture,
            ble::ble_start_scan,
            ble::ble_scan_status,
            ble::ble_cancel_scan,
            ble::ble_connect,
            ble::ble_connected,
            ble::ble_disconnect,
            ble::ble_read,
            ble::ble_set_notifications,
            ble::ble_notifications,
            serial_bridge::bridge_start,
            serial_bridge::bridge_status,
            serial_bridge::bridge_stop,
            serial_bridge::spy_traffic,
            virtual_ports::virtual_serial_ports,
            // Serial Port Commands
            commands::serial_cmd::list_ports,
            commands::serial_cmd::open_port,
            commands::serial_cmd::cancel_serial_reconnect,
            commands::serial_cmd::set_serial_auto_reconnect,
            commands::file_cmd::save_text_file,
            commands::serial_cmd::close_port,
            commands::serial_cmd::serial_connection_state,
            commands::serial_cmd::write_serial,
            commands::serial_cmd::write_serial_bytes,
            commands::serial_cmd::set_control_pin,
            commands::serial_cmd::start_recording,
            commands::serial_cmd::stop_recording,
            commands::serial_cmd::serial_recording_state,

            // MQTT Commands
            mqtt_cmd::mqtt_begin_attempt,
            mqtt_cmd::mqtt_connection_state,
            mqtt_cmd::cancel_mqtt,
            mqtt_cmd::connect_mqtt,
            mqtt_cmd::disconnect_mqtt,
            mqtt_cmd::publish_mqtt,
            mqtt_cmd::subscribe_mqtt,
            mqtt_cmd::unsubscribe_mqtt,
            mqtt_cmd::check_file_exists
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(bridge) = app.try_state::<serial_bridge::Bridge>() {
                    bridge.shutdown();
                }
                if let Some(state) = app.try_state::<ble::Ble>() {
                    tauri::async_runtime::block_on(state.shutdown());
                }
                if let Some(state) = app.try_state::<mqtt_cmd::MqttState>() {
                    tauri::async_runtime::block_on(state.service.shutdown());
                }
                if let Some(state) = app.try_state::<SerialState>() {
                    let retired = state.session.lock().ok().and_then(|mut session| {
                        let _ = session.stop();
                        session.take_retired_reconnect()
                    });
                    if let Some(worker) = retired { let _ = worker.join(); }
                    if let Ok(mut recording) = state.recording.lock() {
                        if let Err(error) = recording.finish() { eprintln!("{error}"); }
                    }
                    let _ = state.failures.send(serial_session::SessionFailure::Shutdown);
                    let worker = state.cleanup_worker.lock().ok().and_then(|mut worker| worker.take());
                    if let Some(worker) = worker { let _ = worker.join(); }
                }
                if let Some(capture) = app.try_state::<bench_capture::Capture>() {
                    if let Err(error) = capture.shutdown() { eprintln!("{error}"); }
                }
            }
        });
}
