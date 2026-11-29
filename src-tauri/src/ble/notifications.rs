use btleplug::api::{CharPropFlags, Characteristic, ValueNotification};
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

const HISTORY_LIMIT: usize = 256;

type Key = (Uuid, Uuid);

pub(super) fn supports(
    characteristics: &[Characteristic],
    characteristic: &Characteristic,
) -> bool {
    characteristic
        .properties
        .intersects(CharPropFlags::NOTIFY | CharPropFlags::INDICATE)
        && characteristics
            .iter()
            .filter(|other| {
                other.service_uuid == characteristic.service_uuid
                    && other.uuid == characteristic.uuid
            })
            .count()
            == 1
}

#[derive(Clone, Serialize)]
pub struct Notification {
    sequence: u64,
    characteristic_id: usize,
    received_at_ms: u64,
    value: Vec<u8>,
}

#[derive(Default)]
pub(super) struct Inbox {
    active: HashMap<Key, usize>,
    history: VecDeque<Notification>,
    sequence: u64,
}

impl Inbox {
    pub(super) fn is_active(&self, characteristic: &Characteristic) -> bool {
        self.active
            .contains_key(&(characteristic.service_uuid, characteristic.uuid))
    }

    pub(super) fn add(&mut self, characteristic: &Characteristic, id: usize) {
        self.active
            .insert((characteristic.service_uuid, characteristic.uuid), id);
    }

    pub(super) fn remove(&mut self, characteristic: &Characteristic) {
        self.active
            .remove(&(characteristic.service_uuid, characteristic.uuid));
    }

    pub(super) fn push(&mut self, event: ValueNotification) {
        let Some(&characteristic_id) = self.active.get(&(event.service_uuid, event.uuid)) else {
            return;
        };
        if self.history.len() == HISTORY_LIMIT {
            self.history.pop_front();
        }
        self.sequence += 1;
        self.history.push_back(Notification {
            sequence: self.sequence,
            characteristic_id,
            received_at_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            value: event.value,
        });
    }

    pub(super) fn after(&self, sequence: u64) -> Vec<Notification> {
        self.history
            .iter()
            .filter(|event| event.sequence > sequence)
            .cloned()
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn characteristic(service: u128, uuid: u128, properties: CharPropFlags) -> Characteristic {
        Characteristic {
            uuid: Uuid::from_u128(uuid),
            service_uuid: Uuid::from_u128(service),
            properties,
            descriptors: Default::default(),
        }
    }

    #[test]
    fn only_unique_notify_or_indicate_characteristics_are_subscribable() {
        let notify = characteristic(1, 3, CharPropFlags::NOTIFY);
        let indicate = characteristic(2, 3, CharPropFlags::INDICATE);
        let read = characteristic(1, 4, CharPropFlags::READ);
        let all = [notify.clone(), indicate.clone(), read.clone()];
        assert!(supports(&all, &notify));
        assert!(supports(&all, &indicate));
        assert!(!supports(&all, &read));
        assert!(!supports(&[notify.clone(), notify.clone()], &notify));
    }

    #[test]
    fn notification_history_is_bounded_and_keeps_bytes_and_service_identity() {
        let first = characteristic(1, 3, CharPropFlags::NOTIFY);
        let second = characteristic(2, 3, CharPropFlags::NOTIFY);
        let event = |characteristic: &Characteristic, value| ValueNotification {
            uuid: characteristic.uuid,
            service_uuid: characteristic.service_uuid,
            value,
        };
        let mut inbox = Inbox::default();
        inbox.add(&first, 4);
        inbox.push(event(&second, vec![0x99]));
        for _ in 0..HISTORY_LIMIT {
            inbox.push(event(&first, vec![0, 0x80, 0xff]));
        }
        inbox.remove(&first);
        inbox.add(&second, 7);
        inbox.push(event(&first, vec![0x99]));
        inbox.push(event(&second, vec![]));
        let history = inbox.after(0);
        assert_eq!(history.len(), HISTORY_LIMIT);
        assert_eq!(history[0].sequence, 2);
        assert_eq!(history[0].characteristic_id, 4);
        assert_eq!(history[0].value, [0, 0x80, 0xff]);
        let tail = inbox.after(HISTORY_LIMIT as u64);
        assert_eq!(tail.len(), 1);
        assert_eq!(tail[0].characteristic_id, 7);
        assert!(tail[0].value.is_empty());
        assert_eq!(inbox.after(0).len(), HISTORY_LIMIT);
    }
}
