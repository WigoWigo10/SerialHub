use super::*;
use std::path::PathBuf;

struct Supplies(PathBuf);

impl Supplies {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("serialhub-power-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        Self(root)
    }

    fn add(&self, name: &str, fields: &[(&str, &str)]) {
        let path = self.0.join(name);
        fs::create_dir(&path).unwrap();
        for (key, value) in fields {
            fs::write(path.join(key), format!("{value}\n")).unwrap();
        }
    }

    fn status(&self) -> PowerStatus {
        read_status_from(&self.0).unwrap()
    }
}

impl Drop for Supplies {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn charging_and_external_power_are_distinct() {
    let root = Supplies::new();
    root.add("AC", &[("type", "Mains"), ("online", "1")]);
    root.add(
        "BAT0",
        &[
            ("type", "Battery"),
            ("status", "Not charging"),
            ("capacity", "72"),
        ],
    );
    let status = root.status();
    assert_eq!(status.ac_online, Some(true));
    assert_eq!(status.charging, Some(false));
    assert_eq!(status.percent, Some(72));
    assert_eq!(status.battery_saver, None);
    assert_eq!(status.remaining_seconds, None);
}

#[test]
fn discharge_estimates_remaining_time_from_matching_units() {
    let root = Supplies::new();
    root.add("AC", &[("type", "Mains"), ("online", "0")]);
    root.add(
        "BAT0",
        &[
            ("type", "Battery"),
            ("status", "Discharging"),
            ("energy_now", "1500000"),
            ("energy_full", "3000000"),
            ("power_now", "500000"),
        ],
    );
    let status = root.status();
    assert_eq!(status.ac_online, Some(false));
    assert_eq!(status.battery_present, Some(true));
    assert_eq!(status.percent, Some(50));
    assert_eq!(status.remaining_seconds, Some(10800));
    assert_eq!(estimate_seconds(Some(10), Some(0)), None);
}

#[test]
fn ignores_missing_and_peripheral_batteries() {
    let root = Supplies::new();
    root.add("BAT0", &[("type", "Battery"), ("present", "0")]);
    root.add(
        "mouse",
        &[("type", "Battery"), ("scope", "Device"), ("capacity", "99")],
    );
    root.add("AC", &[("type", "USB_C"), ("online", "1")]);
    let status = root.status();
    assert_eq!(status.ac_online, Some(true));
    assert_eq!(status.battery_present, Some(false));
    assert_eq!(status.percent, None);
    assert_eq!(read_status_from(&root.0.join("absent")), None);
}

#[test]
fn combines_multiple_batteries_by_energy() {
    let root = Supplies::new();
    root.add(
        "BAT0",
        &[
            ("type", "Battery"),
            ("energy_now", "20"),
            ("energy_full", "40"),
        ],
    );
    root.add(
        "BAT1",
        &[
            ("type", "Battery"),
            ("energy_now", "0"),
            ("energy_full", "10"),
        ],
    );
    let status = root.status();
    assert_eq!(status.percent, Some(40));
    assert_eq!(status.charging, None);
    assert_eq!(status.remaining_seconds, None);
}
