//! Owns both ends of the active Serial bridge.
use crate::{
    commands::serial_cmd::gui_config, serial_recording::transmit, serial_session::transient_error,
    SerialState,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serialhub_core::{FlowControl, SerialConfig, SerialConnection};
use std::{
    collections::VecDeque,
    io::{self, Read, Write},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

mod recording;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortSettings {
    port_name: String,
    baud_rate: u32,
    data_bits: u8,
    flow_control: String,
    parity: String,
    stop_bits: u8,
}

impl PortSettings {
    fn config(self) -> Result<SerialConfig, String> {
        if self.port_name.trim().is_empty()
            || self.baud_rate == 0
            || !(5..=8).contains(&self.data_bits)
            || !(1..=2).contains(&self.stop_bits)
            || !matches!(self.parity.as_str(), "None" | "Odd" | "Even")
            || !matches!(self.flow_control.as_str(), "None" | "Hardware")
        {
            return Err("invalid_settings".into());
        }
        let mut config = gui_config(
            self.port_name,
            self.baud_rate,
            self.data_bits,
            &self.flow_control,
            &self.parity,
            self.stop_bits,
        );
        config.timeout = Duration::from_millis(50);
        Ok(config)
    }
}

fn same_port(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.trim_start_matches(r"\\.\")
            .eq_ignore_ascii_case(b.trim_start_matches(r"\\.\"))
    } else {
        a == b
    }
}

#[derive(Clone, Default, Serialize)]
struct Direction {
    received: u64,
    forwarded: u64,
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    #[default]
    Bridge,
    Spy,
}

const SPY_HISTORY_LIMIT: usize = 96;

#[derive(Clone, Serialize)]
struct SpyChunk {
    sequence: u64,
    side: &'static str,
    received_at_ms: u64,
    bytes: Vec<u8>,
}

#[derive(Default)]
struct SpyHistory {
    sequence: u64,
    chunks: VecDeque<SpyChunk>,
}

#[derive(Serialize)]
pub struct SpyBatch {
    chunks: Vec<SpyChunk>,
    overwritten: u64,
}

impl SpyHistory {
    fn push(&mut self, side: &'static str, bytes: &[u8]) {
        self.sequence += 1;
        if self.chunks.len() == SPY_HISTORY_LIMIT {
            self.chunks.pop_front();
        }
        self.chunks.push_back(SpyChunk {
            sequence: self.sequence,
            side,
            received_at_ms: now_ms(),
            bytes: bytes.to_vec(),
        });
    }

    fn after(&self, sequence: u64) -> SpyBatch {
        SpyBatch {
            chunks: self
                .chunks
                .iter()
                .filter(|chunk| chunk.sequence > sequence)
                .cloned()
                .collect(),
            overwritten: self.sequence - self.chunks.len() as u64,
        }
    }
}

#[derive(Clone, Serialize)]
struct Fault {
    side: &'static str,
    operation: &'static str,
    message: String,
}

#[derive(Clone, Default, Serialize)]
pub struct Snapshot {
    id: Option<String>,
    running: bool,
    port_a: String,
    port_b: String,
    a_to_b: Direction,
    b_to_a: Direction,
    fault: Option<Fault>,
    mode: Mode,
    recording: Option<recording::RecordingStatus>,
}

#[derive(Default)]
struct Progress {
    directions: [Direction; 2],
    fault: Option<Fault>,
    spy: SpyHistory,
}

#[derive(Default)]
struct TransferState {
    running: AtomicBool,
    progress: Mutex<Progress>,
    recording: Mutex<Option<recording::Recorder>>,
}

impl TransferState {
    fn fail(&self, fault: Fault) {
        self.progress.lock().fault.get_or_insert(fault);
        self.running.store(false, Ordering::Release);
    }

    fn record(&self, received_at_ms: u64, source: &'static str, bytes: &[u8], forwarded: usize) {
        if let Some(recorder) = self.recording.lock().as_ref() {
            recorder.push(recording::Chunk {
                received_at_ms,
                source,
                bytes: bytes.to_vec(),
                forwarded,
            });
        }
    }
}

fn forward(
    mut reader: impl Read,
    mut writer: Option<impl Write>,
    transfer: &TransferState,
    direction: usize,
) -> Result<(), Fault> {
    let [source, target] = if direction == 0 {
        ["A", "B"]
    } else {
        ["B", "A"]
    };
    let mut buffer = [0; 1024];
    while transfer.running.load(Ordering::Acquire) {
        let count = match reader.read(&mut buffer) {
            Ok(0) => {
                return Err(Fault {
                    side: source,
                    operation: "read",
                    message: io::Error::from(io::ErrorKind::UnexpectedEof).to_string(),
                });
            }
            Ok(count) => count,
            Err(error) if transient_error(&error) => continue,
            Err(error) => {
                return Err(Fault {
                    side: source,
                    operation: "read",
                    message: error.to_string(),
                })
            }
        };
        let received_at_ms = now_ms();
        {
            let mut progress = transfer.progress.lock();
            progress.directions[direction].received += count as u64;
            if writer.is_none() {
                progress.spy.push(source, &buffer[..count]);
            }
        }
        let Some(writer) = writer.as_mut() else {
            transfer.record(received_at_ms, source, &buffer[..count], 0);
            continue;
        };
        if !transfer.running.load(Ordering::Acquire) {
            transfer.record(received_at_ms, source, &buffer[..count], 0);
            break;
        }
        let sent = transmit(writer, &buffer[..count]);
        transfer.progress.lock().directions[direction].forwarded += sent.accepted as u64;
        transfer.record(received_at_ms, source, &buffer[..count], sent.accepted);
        if let Some(error) = sent.error {
            return Err(Fault {
                side: target,
                operation: "write",
                message: error.to_string(),
            });
        }
    }
    Ok(())
}

fn spawn_direction(
    reader: impl Read + Send + 'static,
    writer: Option<impl Write + Send + 'static>,
    transfer: Arc<TransferState>,
    direction: usize,
) -> io::Result<(JoinHandle<()>, mpsc::Sender<()>)> {
    let (start, ready) = mpsc::channel();
    let worker = thread::Builder::new()
        .name(format!("serial-bridge-{direction}"))
        .spawn(move || {
            if ready.recv().is_err() {
                return;
            }
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                forward(reader, writer, &transfer, direction)
            }));
            match result {
                Ok(Ok(())) => {}
                Ok(Err(fault)) => transfer.fail(fault),
                Err(_) => transfer.fail(Fault {
                    side: if direction == 0 { "A" } else { "B" },
                    operation: "worker",
                    message: "Serial worker terminated".into(),
                }),
            }
        })?;
    Ok((worker, start))
}

struct Session {
    transfer: Arc<TransferState>,
    workers: Vec<JoinHandle<()>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.transfer.running.store(false, Ordering::Release);
        for worker in self.workers.drain(..) {
            let _ = worker.join();
        }
    }
}

#[derive(Default)]
struct State {
    session: Option<Session>,
    snapshot: Snapshot,
    spy: SpyHistory,
}

impl State {
    fn start(
        &mut self,
        mut a: SerialConfig,
        mut b: SerialConfig,
        mode: Mode,
        recording_path: Option<String>,
    ) -> Result<Snapshot, String> {
        if same_port(&a.port_name, &b.port_name) {
            return Err("same_port".into());
        }
        if self.status().running {
            return Err("bridge_busy".into());
        }
        if mode == Mode::Spy {
            a.flow_control = FlowControl::None;
            b.flow_control = FlowControl::None;
        }
        let port_a = SerialConnection::open(&a).map_err(|error| format!("A: {error}"))?;
        let port_b = SerialConnection::open(&b).map_err(|error| format!("B: {error}"))?;
        let ((read_a, write_b), (read_b, write_a)) = match mode {
            Mode::Spy => ((port_a, None), (port_b, None)),
            Mode::Bridge => {
                let read_a = port_a.try_clone().map_err(|error| format!("A: {error}"))?;
                let read_b = port_b.try_clone().map_err(|error| format!("B: {error}"))?;
                ((read_a, Some(port_b)), (read_b, Some(port_a)))
            }
        };
        let transfer = Arc::new(TransferState::default());
        let mut session = Session {
            transfer: transfer.clone(),
            workers: Vec::with_capacity(2),
        };
        let (worker, start_a) = spawn_direction(read_a, write_b, transfer.clone(), 0)
            .map_err(|error| format!("A → B: {error}"))?;
        session.workers.push(worker);
        let (worker, start_b) = spawn_direction(read_b, write_a, transfer.clone(), 1)
            .map_err(|error| format!("B → A: {error}"))?;
        session.workers.push(worker);
        let id = uuid::Uuid::new_v4().to_string();
        if let Some(path) = recording_path {
            let recorder = recording::Recorder::start(path, &id, mode, &a.port_name, &b.port_name)
                .map_err(|error| {
                    if error.kind() == io::ErrorKind::AlreadyExists {
                        "recording_exists".to_owned()
                    } else {
                        error.to_string()
                    }
                })?;
            *transfer.recording.lock() = Some(recorder);
        }
        self.snapshot = Snapshot {
            id: Some(id),
            running: true,
            port_a: a.port_name,
            port_b: b.port_name,
            mode,
            ..Snapshot::default()
        };
        self.spy = SpyHistory::default();
        transfer.running.store(true, Ordering::Release);
        self.session = Some(session);
        let _ = start_a.send(());
        let _ = start_b.send(());
        Ok(self.status())
    }

    fn status(&mut self) -> Snapshot {
        if let Some(session) = &self.session {
            if !session.transfer.running.load(Ordering::Acquire) {
                return self.stop();
            }
            let transfer = session.transfer.clone();
            self.snapshot_progress(&transfer);
            self.snapshot.recording = transfer
                .recording
                .lock()
                .as_ref()
                .map(recording::Recorder::status);
        }
        self.snapshot.clone()
    }

    fn snapshot_progress(&mut self, transfer: &TransferState) {
        let progress = transfer.progress.lock();
        [self.snapshot.a_to_b, self.snapshot.b_to_a] = progress.directions.clone();
        self.snapshot.fault = progress.fault.clone();
    }

    fn stop(&mut self) -> Snapshot {
        if let Some(session) = self.session.take() {
            let transfer = session.transfer.clone();
            drop(session);
            self.snapshot_progress(&transfer);
            self.spy = std::mem::take(&mut transfer.progress.lock().spy);
            let recorder = transfer.recording.lock().take();
            self.snapshot.recording = recorder.map(recording::Recorder::finish);
            self.snapshot.running = false;
        }
        self.snapshot.clone()
    }

    fn spy_traffic(&self, id: &str, after_sequence: u64) -> Result<SpyBatch, String> {
        if self.snapshot.id.as_deref() != Some(id) || self.snapshot.mode != Mode::Spy {
            return Err("bridge_stale".into());
        }
        Ok(match &self.session {
            Some(session) => session.transfer.progress.lock().spy.after(after_sequence),
            None => self.spy.after(after_sequence),
        })
    }
}

#[derive(Default)]
pub struct Bridge(Mutex<State>);

impl Bridge {
    pub fn reserved(&self) -> bool {
        self.0.lock().status().running
    }

    pub fn shutdown(&self) {
        self.0.lock().stop();
    }
}

#[tauri::command]
pub async fn bridge_start(
    app: AppHandle,
    a: PortSettings,
    b: PortSettings,
    mode: Option<Mode>,
    recording_path: Option<String>,
) -> Result<Snapshot, String> {
    let a = a.config()?;
    let b = b.config()?;
    tauri::async_runtime::spawn_blocking(move || {
        // Match the Serial monitor's lock order when checking ownership.
        let serial = app.state::<SerialState>();
        let session = serial.session.lock().map_err(|error| error.to_string())?;
        if session.snapshot().connected {
            return Err("serial_busy".into());
        }
        app.state::<Bridge>()
            .0
            .lock()
            .start(a, b, mode.unwrap_or_default(), recording_path)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spy_traffic(
    app: AppHandle,
    id: String,
    after_sequence: u64,
) -> Result<SpyBatch, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Bridge>()
            .0
            .lock()
            .spy_traffic(&id, after_sequence)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn bridge_status(app: AppHandle) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Bridge>().0.lock().status())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn bridge_stop(app: AppHandle, id: String) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bridge = app.state::<Bridge>();
        let mut state = bridge.0.lock();
        if state.snapshot.id.as_deref() != Some(id.as_str()) {
            return Err("bridge_stale".into());
        }
        Ok(state.stop())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    fn pty(baud: u32) -> (serialport::TTYPort, SerialConfig) {
        use serialport::SerialPort;

        let (mut peer, port) = serialport::TTYPort::pair().unwrap();
        let config = SerialConfig::new(port.name().unwrap(), baud);
        drop(port);
        peer.set_timeout(Duration::from_secs(2)).unwrap();
        (peer, config)
    }

    #[cfg(target_os = "linux")]
    fn recording_path() -> String {
        std::env::temp_dir()
            .join(format!("serialhub-pty-{}.jsonl", uuid::Uuid::new_v4()))
            .into_os_string()
            .into_string()
            .unwrap()
    }

    #[cfg(target_os = "linux")]
    fn check_recording(path: &str, mode: &str, a: &[u8], b: &[u8]) {
        let contents = std::fs::read_to_string(path).unwrap();
        std::fs::remove_file(path).unwrap();
        let rows: Vec<serde_json::Value> = contents
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(rows[0]["mode"], mode);
        assert_eq!(rows.last().unwrap()["type"], "end");
        assert_eq!(rows.last().unwrap()["dropped_chunks"], 0);
        for (side, expected) in [("A", a), ("B", b)] {
            let mut bytes = Vec::new();
            let mut forwarded = 0;
            for row in rows.iter().filter(|row| row["source"] == side) {
                bytes.extend(serde_json::from_value::<Vec<u8>>(row["bytes"].clone()).unwrap());
                forwarded += row["forwarded"].as_u64().unwrap();
            }
            assert_eq!(bytes, expected);
            assert_eq!(
                forwarded,
                if mode == "bridge" {
                    expected.len() as u64
                } else {
                    0
                }
            );
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn native_pty_spy_captures_both_inputs_without_forwarding() {
        use serialport::SerialPort;

        let (mut peer_a, a) = pty(115200);
        let (mut peer_b, b) = pty(9600);
        let mut state = State::default();
        let path = recording_path();
        let started = state
            .start(a.clone(), b.clone(), Mode::Spy, Some(path.clone()))
            .unwrap();
        let id = started.id.unwrap();
        let bytes_a = [0, 128, 255, 13];
        let bytes_b = [255, 0, 10];
        peer_a.write_all(&bytes_a).unwrap();
        peer_b.write_all(&bytes_b).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        loop {
            let current = state.status();
            assert!(current.running);
            if current.a_to_b.received == bytes_a.len() as u64
                && current.b_to_a.received == bytes_b.len() as u64
            {
                break;
            }
            assert!(std::time::Instant::now() < deadline);
            thread::sleep(Duration::from_millis(5));
        }
        for peer in [&mut peer_a, &mut peer_b] {
            peer.set_timeout(Duration::from_millis(70)).unwrap();
            assert_eq!(
                peer.read(&mut [0]).unwrap_err().kind(),
                io::ErrorKind::TimedOut
            );
        }
        let stopped = state.stop();
        assert_eq!(stopped.a_to_b.forwarded + stopped.b_to_a.forwarded, 0);
        check_recording(&path, "spy", &bytes_a, &bytes_b);
        let batch = state.spy_traffic(&id, 0).unwrap();
        let captured = |side| {
            batch
                .chunks
                .iter()
                .filter(|chunk| chunk.side == side)
                .flat_map(|chunk| chunk.bytes.iter().copied())
                .collect::<Vec<_>>()
        };
        assert_eq!(captured("A"), bytes_a);
        assert_eq!(captured("B"), bytes_b);
        assert!(batch.chunks.iter().all(|chunk| chunk.received_at_ms > 0));
        assert!(state.spy_traffic("stale", 0).is_err());
        state.start(a, b, Mode::Spy, None).unwrap();
        assert!(state.spy_traffic(&id, 0).is_err());
    }

    #[test]
    fn spy_history_is_bounded_and_resumes_after_a_cursor() {
        let mut history = SpyHistory::default();
        for _ in 0..SPY_HISTORY_LIMIT + 1 {
            history.push("B", &[0, 255]);
        }
        let all = history.after(0);
        assert_eq!(all.overwritten, 1);
        assert_eq!(all.chunks.len(), SPY_HISTORY_LIMIT);
        assert_eq!(all.chunks[0].sequence, 2);
        let tail = history.after(SPY_HISTORY_LIMIT as u64);
        assert_eq!(tail.chunks.len(), 1);
        assert_eq!(tail.chunks[0].bytes, [0, 255]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn native_pty_bridge_round_trip_and_reopening() {
        let (mut peer_a, a) = pty(115200);
        let (mut peer_b, b) = pty(9600);
        let mut state = State::default();
        let path = recording_path();
        let started = state
            .start(a.clone(), b.clone(), Mode::Bridge, Some(path.clone()))
            .unwrap();
        assert!(started.running);
        assert_eq!(
            (&started.port_a, &started.port_b),
            (&a.port_name, &b.port_name)
        );

        let a_payload: Vec<_> = (0..2049).map(|index| index as u8).collect();
        let b_payload: Vec<_> = (0..1537).map(|index| (255 - index % 256) as u8).collect();
        peer_a.write_all(&a_payload).unwrap();
        peer_b.write_all(&b_payload).unwrap();
        let mut received_a = vec![0; b_payload.len()];
        let mut received_b = vec![0; a_payload.len()];
        peer_b.read_exact(&mut received_b).unwrap();
        peer_a.read_exact(&mut received_a).unwrap();
        assert_eq!(received_b, a_payload);
        assert_eq!(received_a, b_payload);

        let stopped = state.stop();
        check_recording(&path, "bridge", &a_payload, &b_payload);
        assert!(!stopped.running);
        assert_eq!(stopped.id, started.id);
        assert!(stopped.fault.is_none());
        assert_eq!(
            (stopped.a_to_b.received, stopped.a_to_b.forwarded),
            (2049, 2049)
        );
        assert_eq!(
            (stopped.b_to_a.received, stopped.b_to_a.forwarded),
            (1537, 1537)
        );
        let restarted = state.start(a, b, Mode::Bridge, None).unwrap();
        assert!(restarted.running);
        assert_ne!(restarted.id, stopped.id);
        assert_eq!(restarted.a_to_b.forwarded + restarted.b_to_a.forwarded, 0);
        assert!(!state.stop().running);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn native_pty_loss_releases_surviving_port_and_failed_start_rolls_back() {
        let (_peer_a, a) = pty(115200);
        let (peer_b, mut b) = pty(9600);
        let mut state = State::default();
        state
            .start(a.clone(), b.clone(), Mode::Bridge, None)
            .unwrap();
        drop(peer_b);

        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        let stopped = loop {
            let snapshot = state.status();
            if !snapshot.running {
                break snapshot;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "PTY hang-up was not detected"
            );
            thread::sleep(Duration::from_millis(10));
        };
        let fault = stopped.fault.unwrap();
        assert_eq!((fault.side, fault.operation), ("B", "read"));
        assert!(SerialConnection::open(&a).is_ok());
        b.port_name.push_str("/missing");
        let error = state.start(a.clone(), b, Mode::Bridge, None).err().unwrap();
        assert!(error.starts_with("B:"), "{error}");
        assert!(SerialConnection::open(&a).is_ok());
    }

    struct Input(mpsc::Receiver<Vec<u8>>);

    impl Read for Input {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            match self.0.recv_timeout(Duration::from_millis(10)) {
                Ok(bytes) => {
                    buffer[..bytes.len()].copy_from_slice(&bytes);
                    Ok(bytes.len())
                }
                Err(mpsc::RecvTimeoutError::Timeout) => Err(io::ErrorKind::TimedOut.into()),
                Err(mpsc::RecvTimeoutError::Disconnected) => Err(io::ErrorKind::BrokenPipe.into()),
            }
        }
    }

    struct Output(mpsc::Sender<u8>);

    impl Write for Output {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            let accepted = bytes.len().min(2);
            for byte in &bytes[..accepted] {
                self.0.send(*byte).map_err(|_| io::ErrorKind::BrokenPipe)?;
            }
            Ok(accepted)
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn workers_forward_binary_data_in_both_directions_and_stop_together() {
        let transfer = Arc::new(TransferState::default());
        let mut session = Session {
            transfer: transfer.clone(),
            workers: Vec::new(),
        };
        let (to_a, read_a) = mpsc::channel();
        let (to_b, read_b) = mpsc::channel();
        let (write_a, from_a) = mpsc::channel();
        let (write_b, from_b) = mpsc::channel();
        let (a, start_a) =
            spawn_direction(Input(read_a), Some(Output(write_b)), transfer.clone(), 0).unwrap();
        let (b, start_b) =
            spawn_direction(Input(read_b), Some(Output(write_a)), transfer.clone(), 1).unwrap();
        session.workers.extend([a, b]);
        transfer.running.store(true, Ordering::Release);
        start_a.send(()).unwrap();
        start_b.send(()).unwrap();
        to_a.send(vec![0, 0x80, 0xff]).unwrap();
        to_b.send(vec![0xff, 0x0a, 0, 0x0d]).unwrap();
        let receive = |rx: &mpsc::Receiver<u8>, count| {
            (0..count)
                .map(|_| rx.recv_timeout(Duration::from_secs(2)).unwrap())
                .collect::<Vec<_>>()
        };
        assert_eq!(receive(&from_b, 3), [0, 0x80, 0xff]);
        assert_eq!(receive(&from_a, 4), [0xff, 0x0a, 0, 0x0d]);
        drop(session);
        assert_eq!(from_a.recv(), Err(mpsc::RecvError));
        assert_eq!(from_b.recv(), Err(mpsc::RecvError));
        let progress = transfer.progress.lock();
        assert_eq!(progress.directions[0].received, 3);
        assert_eq!(progress.directions[0].forwarded, 3);
        assert_eq!(progress.directions[1].received, 4);
        assert_eq!(progress.directions[1].forwarded, 4);
        assert!(progress.fault.is_none());
    }

    #[test]
    fn partial_write_failure_preserves_the_exact_forwarded_count_and_stops_the_session() {
        struct FailingWriter(bool);
        impl Write for FailingWriter {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                if std::mem::replace(&mut self.0, false) {
                    Ok(2)
                } else {
                    Err(io::ErrorKind::BrokenPipe.into())
                }
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }

        let transfer = Arc::new(TransferState::default());
        transfer.running.store(true, Ordering::Release);
        let (worker, start) = spawn_direction(
            &[0, 128, 255][..],
            Some(FailingWriter(true)),
            transfer.clone(),
            0,
        )
        .unwrap();
        start.send(()).unwrap();
        worker.join().unwrap();
        assert!(!transfer.running.load(Ordering::Acquire));
        let progress = transfer.progress.lock();
        assert_eq!(progress.directions[0].received, 3);
        assert_eq!(progress.directions[0].forwarded, 2);
        let fault = progress.fault.as_ref().unwrap();
        assert_eq!((fault.side, fault.operation), ("B", "write"));
    }

    #[test]
    fn source_disconnect_names_the_side_and_duplicate_ports_are_rejected() {
        let mut state = State::default();
        let config = SerialConfig::new("bridge-test", 115200);
        assert_eq!(
            state
                .start(config.clone(), config, Mode::Bridge, None)
                .err()
                .as_deref(),
            Some("same_port")
        );

        let transfer = Arc::new(TransferState::default());
        transfer.running.store(true, Ordering::Release);
        let (send, receive) = mpsc::channel();
        drop(send);
        let (worker, start) =
            spawn_direction(Input(receive), Some(io::sink()), transfer.clone(), 1).unwrap();
        start.send(()).unwrap();
        worker.join().unwrap();
        assert!(!transfer.running.load(Ordering::Acquire));
        let progress = transfer.progress.lock();
        let fault = progress.fault.as_ref().unwrap();
        assert_eq!((fault.side, fault.operation), ("B", "read"));
    }
}
