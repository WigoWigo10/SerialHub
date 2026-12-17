use crate::bench_capture::Capture;
use crate::serial_recording::{transmit_reported, RecordingSnapshot};
use crate::serial_session::{spawn_reader, transient_error, ConnectionSnapshot, SessionFailure};
use crate::SerialState;
use serialhub_core::{
    DataBits, FlowControl, Parity, SerialConfig, SerialConnection, SerialPortInfo, StopBits,
};
use std::path::Path;
#[cfg(test)]
use std::time::Duration;
use tauri::{command, AppHandle, Emitter, Manager, State};

#[command]
pub fn list_ports() -> Result<Vec<SerialPortInfo>, String> {
    serialhub_core::list_ports().map_err(|e| format!("Erro: {}", e))
}

#[command]
pub fn open_port(
    app: AppHandle,
    port_name: String,
    baud_rate: u32,
    data_bits: u8,
    flow_control: String,
    parity: String,
    stop_bits: u8,
    state: State<'_, SerialState>,
) -> Result<String, String> {
    let mut session = state.session.lock().map_err(|_| "Lock fail")?;
    if app.state::<crate::serial_bridge::Bridge>().reserved() {
        return Err("Encerre a ponte Serial antes de abrir o monitor.".into());
    }
    let stopped = session.stop();
    let _ = app.emit("serial-connection-state", session.snapshot());
    stopped?;

    println!("Conectando a {}...", port_name);
    let config = gui_config(
        port_name.clone(),
        baud_rate,
        data_bits,
        &flow_control,
        &parity,
        stop_bits,
    );
    let mut port = SerialConnection::open(&config).map_err(|e| format!("Falha ao abrir: {}", e))?;
    let _ = port.clear_input();
    let port_clone = port.try_clone().map_err(|e| e.to_string())?;
    // Preserve the existing best-effort suppression of DTR/RTS on connect.
    let _ = port.set_dtr(false);
    let _ = port.set_rts(false);
    let keep_running = session.start(port, port_name.clone())?;
    let session_id = session.snapshot().session_id;
    let capture = app.state::<Capture>().inner().clone();
    let recording_arc = state.recording.clone();
    let recording_app = app.clone();
    let reader_app = app.clone();
    let worker = spawn_reader(
        port_clone,
        keep_running,
        state.failures.clone(),
        move |data| {
            capture.serial(session_id, false, data);
            if let Ok(mut recording) = recording_arc.lock() {
                if recording.rx(data).is_err() {
                    let _ = recording_app.emit("serial-recording-state", recording.snapshot());
                }
            }
        },
        move |data| {
            reader_app
                .emit("serial-data", data)
                .map_err(|error| error.to_string())
        },
    );
    match worker {
        Ok(worker) => session.workers.push(worker),
        Err(error) => {
            let stopped = session.stop();
            let _ = app.emit("serial-connection-state", session.snapshot());
            stopped?;
            return Err(format!("Falha ao iniciar leitura: {}", error));
        }
    }
    let _ = app.emit("serial-connection-state", session.snapshot());
    Ok(format!("Conectado a {}", port_name))
}

// Keep the GUI's previous fallback rules at the presentation boundary.
pub(crate) fn gui_config(
    port_name: String,
    baud_rate: u32,
    data_bits: u8,
    flow_control: &str,
    parity: &str,
    stop_bits: u8,
) -> SerialConfig {
    let mut config = SerialConfig::new(port_name, baud_rate);
    config.data_bits = match data_bits {
        5 => DataBits::Five,
        6 => DataBits::Six,
        7 => DataBits::Seven,
        _ => DataBits::Eight,
    };
    config.parity = match parity {
        "Odd" => Parity::Odd,
        "Even" => Parity::Even,
        _ => Parity::None,
    };
    config.stop_bits = if stop_bits == 2 {
        StopBits::Two
    } else {
        StopBits::One
    };
    config.flow_control = if flow_control == "Hardware" {
        FlowControl::Hardware
    } else {
        FlowControl::None
    };
    config
}

#[command]
pub async fn close_port(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SerialState>();
        let mut session = state.session.lock().map_err(|_| "Lock fail")?;
        let stopped = session.stop();
        let _ = app.emit("serial-connection-state", session.snapshot());
        stopped?;

        println!("Desconectado.");
        Ok("Desconectado.".to_string())
    })
    .await
    .map_err(|error| format!("Falha ao aguardar o encerramento Serial: {error}"))?
}

#[command]
pub fn serial_connection_state(
    state: State<'_, SerialState>,
) -> Result<ConnectionSnapshot, String> {
    Ok(state.session.lock().map_err(|_| "Lock fail")?.snapshot())
}

#[command]
pub fn write_serial(
    app: AppHandle,
    content: String,
    expected_session_id: Option<u64>,
    state: State<'_, SerialState>,
) -> Result<usize, String> {
    write_bytes(&app, content.as_bytes(), expected_session_id, &state)
}

/// Envia bytes arbitrários (ex.: digitados em HEX). Mesmo caminho de
/// sessão, captura, gravação e eventos de `write_serial`.
#[command]
pub fn write_serial_bytes(
    app: AppHandle,
    content: Vec<u8>,
    expected_session_id: Option<u64>,
    state: State<'_, SerialState>,
) -> Result<usize, String> {
    if content.is_empty() {
        return Err("Nenhum byte para enviar".into());
    }
    write_bytes(&app, &content, expected_session_id, &state)
}

fn write_bytes(
    app: &AppHandle,
    bytes: &[u8],
    expected_session_id: Option<u64>,
    state: &SerialState,
) -> Result<usize, String> {
    let mut port_guard = state.session.lock().map_err(|e| e.to_string())?;
    let session_id = port_guard.snapshot().session_id;
    if expected_session_id.is_some_and(|id| id != session_id) {
        return Err("Sessão Serial alterada; envio não aplicado".into());
    }

    if let Some(port) = port_guard.connection.as_mut() {
        let transfer = transmit_reported(port, bytes, |accepted| {
            app.state::<Capture>().serial(session_id, true, accepted);
            if let Ok(mut recording) = state.recording.lock() {
                if recording.tx(accepted).is_err() {
                    let _ = app.emit("serial-recording-state", recording.snapshot());
                }
            }
            let _ = app.emit("serial-tx", accepted.len());
            let _ = app.emit("serial-sent", accepted);
        });
        if let Some(error) = transfer.error {
            if !transient_error(&error) {
                let _ = state.failures.send(SessionFailure::Fatal {
                    running: port_guard.running.clone(),
                    error: error.to_string(),
                });
            }
            return Err(format!(
                "Erro escrita: {error} ({} de {} bytes aceitos; não reenviados automaticamente). Reenviar pode duplicar o trecho já aceito.",
                transfer.accepted,
                bytes.len()
            ));
        }
        Ok(transfer.accepted)
    } else {
        Err("Porta fechada".to_string())
    }
}

#[command]
pub fn set_control_pin(
    pin: String,
    active: bool,
    expected_session_id: Option<u64>,
    state: State<'_, SerialState>,
) -> Result<(), String> {
    let mut state_port = state.session.lock().map_err(|_| "Falha no Lock")?;
    if expected_session_id.is_some_and(|id| id != state_port.snapshot().session_id) {
        return Err("Sessão Serial alterada; controle não aplicado".into());
    }

    if let Some(port) = state_port.connection.as_mut() {
        let result = match pin.as_str() {
            "DTR" => port.set_dtr(active),
            "RTS" => port.set_rts(active),
            _ => Err(serialport::Error::new(
                serialport::ErrorKind::InvalidInput,
                "Pino inválido",
            )),
        };
        match result {
            Ok(_) => Ok(()),
            Err(e) => Err(format!("Erro pino: {}", e)),
        }
    } else {
        Err("Porta fechada".to_string())
    }
}

#[command]
pub fn start_recording(
    app: AppHandle,
    file_path: String,
    state: State<'_, SerialState>,
) -> Result<(), String> {
    let mut recording = state.recording.lock().map_err(|_| "Lock fail")?;
    recording.start_file(Path::new(&file_path))?;
    let _ = app.emit("serial-recording-state", recording.snapshot());
    Ok(())
}

#[command]
pub fn stop_recording(app: AppHandle, state: State<'_, SerialState>) -> Result<(), String> {
    let mut recording = state.recording.lock().map_err(|_| "Lock fail")?;
    let result = recording.finish();
    let _ = app.emit("serial-recording-state", recording.snapshot());
    result?;
    match recording.snapshot().error {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

#[command]
pub fn serial_recording_state(state: State<'_, SerialState>) -> Result<RecordingSnapshot, String> {
    Ok(state.recording.lock().map_err(|_| "Lock fail")?.snapshot())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gui_config_preserves_supported_settings() {
        let config = gui_config("fake".into(), 57600, 7, "Hardware", "Even", 2);
        assert_eq!(config.port_name, "fake");
        assert_eq!(config.baud_rate, 57600);
        assert_eq!(config.data_bits, DataBits::Seven);
        assert_eq!(config.flow_control, FlowControl::Hardware);
        assert_eq!(config.parity, Parity::Even);
        assert_eq!(config.stop_bits, StopBits::Two);
        assert_eq!(config.timeout, Duration::from_millis(50));
        assert_eq!(
            gui_config("fake".into(), 9600, 5, "None", "Odd", 1).data_bits,
            DataBits::Five
        );
        assert_eq!(
            gui_config("fake".into(), 9600, 6, "None", "Odd", 1).data_bits,
            DataBits::Six
        );
        assert_eq!(
            gui_config("fake".into(), 9600, 8, "None", "Odd", 1).parity,
            Parity::Odd
        );
    }

    #[test]
    fn gui_config_keeps_existing_fallbacks_for_unrecognized_inputs() {
        let config = gui_config("fake".into(), 115200, 0, "Software", "unknown", 0);
        assert_eq!(config.data_bits, DataBits::Eight);
        assert_eq!(config.flow_control, FlowControl::None);
        assert_eq!(config.parity, Parity::None);
        assert_eq!(config.stop_bits, StopBits::One);
    }
}
