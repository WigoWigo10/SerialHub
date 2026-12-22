//! Identifies com0com virtual pairs from the Windows device tree.
//!
//! Only device metadata is read; no port is opened. The pair comes from the
//! device instance ID (`COM0COM\PORT\CNCA1`), because the friendly name of a
//! renamed end (`com0com - serial port emulator (COM15)`) omits it.

use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct VirtualPortEnd {
    pub port_name: String,
    pub pair: u32,
    /// "A" or "B": the two ends of the same pair.
    pub end: &'static str,
}

/// Parses one device entry; anything that is not a com0com port end is ignored.
pub fn parse_entry(device_id: &str, friendly_name: &str) -> Option<VirtualPortEnd> {
    let upper = device_id.to_ascii_uppercase();
    let rest = upper.strip_prefix(r"COM0COM\PORT\CNC")?;
    let mut chars = rest.chars();
    let end = match chars.next()? {
        'A' => "A",
        'B' => "B",
        _ => return None,
    };
    let digits = chars.as_str();
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let pair = digits.parse().ok()?;
    // The port name is the last parenthesised part of the friendly name.
    let open = friendly_name.rfind('(')?;
    let close = friendly_name[open..].find(')')? + open;
    let port_name = friendly_name[open + 1..close].trim();
    if port_name.is_empty() {
        return None;
    }
    Some(VirtualPortEnd {
        port_name: port_name.to_owned(),
        pair,
        end,
    })
}

#[cfg(windows)]
fn query() -> Result<Vec<VirtualPortEnd>, String> {
    use std::collections::HashMap;
    use wmi::{COMLibrary, Variant, WMIConnection};

    let com = COMLibrary::new().map_err(|error| error.to_string())?;
    let wmi = WMIConnection::new(com).map_err(|error| error.to_string())?;
    let rows: Vec<HashMap<String, Variant>> = wmi
        .raw_query(
            "SELECT Name, PNPDeviceID FROM Win32_PnPEntity WHERE Manufacturer = 'Vyacheslav Frolov'",
        )
        .map_err(|error| error.to_string())?;
    let text = |row: &HashMap<String, Variant>, key: &str| match row.get(key) {
        Some(Variant::String(value)) => value.clone(),
        _ => String::new(),
    };
    Ok(rows
        .iter()
        .filter_map(|row| parse_entry(&text(row, "PNPDeviceID"), &text(row, "Name")))
        .collect())
}

#[cfg(not(windows))]
fn query() -> Result<Vec<VirtualPortEnd>, String> {
    Ok(Vec::new())
}

#[tauri::command]
pub async fn virtual_serial_ports() -> Result<Vec<VirtualPortEnd>, String> {
    tauri::async_runtime::spawn_blocking(query)
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn end(port_name: &str, pair: u32, end: &'static str) -> Option<VirtualPortEnd> {
        Some(VirtualPortEnd { port_name: port_name.into(), pair, end })
    }

    #[test]
    fn renamed_and_default_ends_come_from_the_device_id() {
        // Values as reported by Windows 11 with com0com installed.
        assert_eq!(
            parse_entry(r"COM0COM\PORT\CNCA1", "com0com - serial port emulator (COM15)"),
            end("COM15", 1, "A")
        );
        assert_eq!(
            parse_entry(r"COM0COM\PORT\CNCB1", "com0com - serial port emulator (COM26)"),
            end("COM26", 1, "B")
        );
        assert_eq!(
            parse_entry(r"COM0COM\PORT\CNCB0", "com0com - serial port emulator CNCB0 (CNCB0)"),
            end("CNCB0", 0, "B")
        );
    }

    /// Native check on a machine with com0com: `cargo test ... -- --ignored native_wmi`.
    /// Reads device metadata only; no port is opened.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn native_wmi_lists_installed_pairs() {
        let ends = query().unwrap();
        println!("{ends:?}");
        assert!(!ends.is_empty(), "no com0com port found");
        for item in &ends {
            let peer = if item.end == "A" { "B" } else { "A" };
            assert!(
                ends.iter().any(|other| other.pair == item.pair && other.end == peer),
                "pair {} has no {peer} end",
                item.pair
            );
        }
    }

    #[test]
    fn bus_devices_and_other_ports_are_ignored() {
        assert_eq!(
            parse_entry(
                r"ROOT\COM0COM\0001",
                "com0com - bus for serial port pair emulator 1 (COM# <-> COM#)"
            ),
            None
        );
        assert_eq!(parse_entry(r"USB\VID_1A86&PID_55D3\5", "USB-Enhanced-SERIAL CH343 (COM58)"), None);
        assert_eq!(parse_entry(r"COM0COM\PORT\CNCC1", "x (COM1)"), None);
        assert_eq!(parse_entry(r"COM0COM\PORT\CNCA", "x (COM1)"), None);
        assert_eq!(parse_entry(r"COM0COM\PORT\CNCA2", "no port name"), None);
    }
}
