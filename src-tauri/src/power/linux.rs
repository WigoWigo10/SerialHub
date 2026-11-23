use super::PowerStatus;
use std::{fs, path::Path};

pub fn read_status() -> Option<PowerStatus> {
    read_status_from(Path::new("/sys/class/power_supply"))
}

struct Battery {
    charging: Option<bool>,
    discharging: bool,
    capacity: Option<u8>,
    energy: Option<(u64, u64)>,
    seconds: Option<u32>,
}

impl Battery {
    fn read(path: &Path) -> Self {
        let status = read(path, "status");
        let discharging = status.as_deref() == Some("Discharging");
        let energy_now = number(path, "energy_now");
        let energy = energy_now
            .zip(number(path, "energy_full"))
            .filter(|(_, full)| *full > 0);
        let seconds = discharging
            .then(|| {
                number(path, "time_to_empty_now")
                    .and_then(|value| value.try_into().ok())
                    .or_else(|| estimate_seconds(energy_now, number(path, "power_now")))
                    .or_else(|| {
                        estimate_seconds(number(path, "charge_now"), number(path, "current_now"))
                    })
            })
            .flatten();
        Self {
            charging: match status.as_deref() {
                Some("Charging") => Some(true),
                Some("Full" | "Discharging" | "Not charging") => Some(false),
                _ => None,
            },
            discharging,
            capacity: number(path, "capacity")
                .filter(|value| *value <= 100)
                .map(|value| value as u8),
            energy,
            seconds,
        }
    }
}

fn read(path: &Path, field: &str) -> Option<String> {
    let mut value = fs::read_to_string(path.join(field)).ok()?;
    value.truncate(value.trim_end().len());
    Some(value)
}

fn number(path: &Path, field: &str) -> Option<u64> {
    read(path, field)?.parse().ok()
}

fn estimate_seconds(remaining: Option<u64>, rate: Option<u64>) -> Option<u32> {
    let seconds = (u128::from(remaining?) * 3600).checked_div(u128::from(rate?))?;
    seconds.try_into().ok()
}

fn percent(batteries: &[Battery]) -> Option<u8> {
    if let [battery] = batteries {
        if battery.capacity.is_some() {
            return battery.capacity;
        }
    }
    let (now, full) = batteries
        .iter()
        .try_fold((0u128, 0u128), |(now, full), battery| {
            let (energy, capacity) = battery.energy?;
            Some((
                now + u128::from(energy.min(capacity)),
                full + u128::from(capacity),
            ))
        })?;
    (now * 100 + full / 2)
        .checked_div(full)
        .map(|value| value as u8)
}

fn read_status_from(root: &Path) -> Option<PowerStatus> {
    let mut batteries = Vec::new();
    let mut online = Vec::new();
    for entry in fs::read_dir(root).ok()? {
        let path = entry.ok()?.path();
        let Some(kind) = read(&path, "type") else {
            continue;
        };
        if read(&path, "scope").as_deref() == Some("Device") {
            continue;
        }
        if kind == "Battery" && number(&path, "present") != Some(0) {
            batteries.push(Battery::read(&path));
        } else if matches!(kind.as_str(), "Mains" | "Wireless") || kind.starts_with("USB") {
            online.push(match number(&path, "online") {
                Some(0) => Some(false),
                Some(1) => Some(true),
                _ => None,
            });
        }
    }

    let ac_online = if online.contains(&Some(true)) {
        Some(true)
    } else if !online.is_empty() && online.iter().all(|value| *value == Some(false)) {
        Some(false)
    } else {
        None
    };
    let charging = if batteries
        .iter()
        .any(|battery| battery.charging == Some(true))
    {
        Some(true)
    } else if !batteries.is_empty()
        && batteries
            .iter()
            .all(|battery| battery.charging == Some(false))
    {
        Some(false)
    } else {
        None
    };
    let remaining_seconds = match batteries.as_slice() {
        [battery] if ac_online == Some(false) && battery.discharging => battery.seconds,
        _ => None,
    };
    Some(PowerStatus {
        ac_online,
        battery_present: Some(!batteries.is_empty()),
        charging,
        percent: percent(&batteries),
        remaining_seconds,
        battery_saver: None,
    })
}

#[cfg(test)]
mod tests;
