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
    /// Blocks the target did not take in time (closed or idle peer); the
    /// remainder was discarded and the session kept running.
    stalled_writes: u64,
}

/// The target is not draining its input (e.g. a virtual pair end nobody has
/// open). Other write errors stay fatal.
fn stalled_write(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::WriteZero | io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
    )
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    #[default]
    Bridge,
    Spy,
    /// Ponte entre a porta real (A) e a ponta de um par virtual (B) usada por outro programa.
    Intercept,
}

const SPY_HISTORY_LIMIT: usize = 96;

#[derive(Clone, Serialize)]
struct SpyChunk {
    sequence: u64,
    side: &'static str,
    received_at_ms: u64,
    bytes: Vec<u8>,
    /// Bytes aceitos pelo outro lado; `None` quando a sessão não encaminha (escuta).
    forwarded: Option<u64>,
}

/// Width of one timeline interval.
const TIMELINE_BUCKET_MS: u64 = 100;
/// Span kept by the timeline (600 intervals).
const TIMELINE_SPAN_MS: u64 = 60_000;

/// Traffic of one direction within one interval. Counted for every block,
/// so it stays complete when the block history is overwritten.
#[derive(Clone, Copy, Default, Serialize, PartialEq, Eq, Debug)]
struct TimelineCount {
    bytes: u64,
    /// Bytes the other side accepted; equals `bytes` in passive listening.
    forwarded: u64,
    chunks: u32,
    /// Blocks the other side accepted only in part.
    partial: u32,
    stalled: u32,
}

#[derive(Clone, Serialize, PartialEq, Eq, Debug)]
struct TimelineBucket {
    start_ms: u64,
    /// Index 0: A → B, index 1: B → A.
    sides: [TimelineCount; 2],
    fault: bool,
}

/// Sparse ring of intervals that had traffic, kept for `TIMELINE_SPAN_MS`
/// before the newest one.
#[derive(Default)]
struct Timeline {
    buckets: VecDeque<TimelineBucket>,
}

impl Timeline {
    fn bucket(&mut self, at_ms: u64) -> Option<&mut TimelineBucket> {
        let start_ms = at_ms - at_ms % TIMELINE_BUCKET_MS;
        match self.buckets.back() {
            // The clock moved back: keep the order, count in the newest interval.
            Some(last) if last.start_ms > start_ms => {}
            Some(last) if last.start_ms == start_ms => {}
            _ => {
                self.buckets.push_back(TimelineBucket {
                    start_ms,
                    sides: Default::default(),
                    fault: false,
                });
                let oldest = start_ms.saturating_sub(TIMELINE_SPAN_MS - TIMELINE_BUCKET_MS);
                while self.buckets.front().is_some_and(|bucket| bucket.start_ms < oldest) {
                    self.buckets.pop_front();
                }
            }
        }
        self.buckets.back_mut()
    }

    fn count(&mut self, side: usize, at_ms: u64, bytes: usize, forwarded: Option<usize>) {
        if let Some(bucket) = self.bucket(at_ms) {
            let count = &mut bucket.sides[side];
            count.bytes += bytes as u64;
            count.forwarded += forwarded.unwrap_or(bytes) as u64;
            count.chunks += 1;
            if forwarded.is_some_and(|accepted| accepted < bytes) {
                count.partial += 1;
            }
        }
    }

    fn stalled(&mut self, side: usize, at_ms: u64) {
        if let Some(bucket) = self.bucket(at_ms) {
            bucket.sides[side].stalled += 1;
        }
    }

    fn fault(&mut self, at_ms: u64) {
        if let Some(bucket) = self.bucket(at_ms) {
            bucket.fault = true;
        }
    }
}

#[derive(Default)]
struct SpyHistory {
    sequence: u64,
    chunks: VecDeque<SpyChunk>,
    timeline: Timeline,
}

#[derive(Serialize)]
pub struct SpyBatch {
    chunks: Vec<SpyChunk>,
    overwritten: u64,
    /// Intervals with traffic in the last minute, oldest first.
    timeline: Vec<TimelineBucket>,
    bucket_ms: u64,
}

impl SpyHistory {
    fn push(
        &mut self,
        side: &'static str,
        received_at_ms: u64,
        bytes: &[u8],
        forwarded: Option<usize>,
    ) {
        self.sequence += 1;
        self.timeline
            .count(usize::from(side == "B"), received_at_ms, bytes.len(), forwarded);
        if self.chunks.len() == SPY_HISTORY_LIMIT {
            self.chunks.pop_front();
        }
        self.chunks.push_back(SpyChunk {
            sequence: self.sequence,
            side,
            received_at_ms,
            bytes: bytes.to_vec(),
            forwarded: forwarded.map(|count| count as u64),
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
            timeline: self.timeline.buckets.iter().cloned().collect(),
            bucket_ms: TIMELINE_BUCKET_MS,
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
        let mut progress = self.progress.lock();
        if progress.fault.is_none() {
            progress.spy.timeline.fault(now_ms());
        }
        progress.fault.get_or_insert(fault);
        drop(progress);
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
        let bytes = &buffer[..count];
        transfer.progress.lock().directions[direction].received += count as u64;
        let Some(writer) = writer.as_mut() else {
            transfer
                .progress
                .lock()
                .spy
                .push(source, received_at_ms, bytes, None);
            transfer.record(received_at_ms, source, bytes, 0);
            continue;
        };
        if !transfer.running.load(Ordering::Acquire) {
            transfer
                .progress
                .lock()
                .spy
                .push(source, received_at_ms, bytes, Some(0));
            transfer.record(received_at_ms, source, bytes, 0);
            break;
        }
        let sent = transmit(writer, bytes);
        {
            // The history shows the block with the prefix the target accepted.
            let mut progress = transfer.progress.lock();
            progress.directions[direction].forwarded += sent.accepted as u64;
            if sent.error.as_ref().is_some_and(stalled_write) {
                progress.directions[direction].stalled_writes += 1;
                progress.spy.timeline.stalled(direction, received_at_ms);
            }
            progress
                .spy
                .push(source, received_at_ms, bytes, Some(sent.accepted));
        }
        transfer.record(received_at_ms, source, &buffer[..count], sent.accepted);
        if let Some(error) = sent.error.filter(|error| !stalled_write(error)) {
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
            Mode::Bridge | Mode::Intercept => {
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
        if self.snapshot.id.as_deref() != Some(id) {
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
            history.push("B", 1, &[0, 255], None);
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
        // Bridge and Intercept keep the same per-block history as the passive mode.
        let history = progress.spy.after(0);
        let side = |name| {
            history
                .chunks
                .iter()
                .filter(|chunk| chunk.side == name)
                .collect::<Vec<_>>()
        };
        let (from_a, from_b) = (side("A"), side("B"));
        assert_eq!(from_a.len(), 1);
        assert_eq!(from_a[0].bytes, [0, 0x80, 0xff]);
        assert_eq!(from_a[0].forwarded, Some(3));
        assert_eq!(from_b[0].bytes, [0xff, 0x0a, 0, 0x0d]);
        assert_eq!(from_b[0].forwarded, Some(4));
        assert!(history.chunks.iter().all(|chunk| chunk.received_at_ms > 0));
    }

    #[test]
    fn timeline_counts_every_block_per_interval_and_keeps_one_minute() {
        let mut history = SpyHistory::default();
        history.push("A", 1_000, &[1, 2, 3], Some(3));
        history.push("A", 1_099, &[4], Some(0));
        history.push("B", 1_050, &[5, 6], None);
        history.timeline.stalled(0, 1_099);
        history.push("B", 1_100, &[7], Some(1));
        let batch = history.after(0);
        assert_eq!(batch.bucket_ms, 100);
        assert_eq!(batch.timeline.len(), 2);
        let first = &batch.timeline[0];
        assert_eq!(first.start_ms, 1_000);
        assert_eq!(first.sides[0], TimelineCount { bytes: 4, forwarded: 3, chunks: 2, partial: 1, stalled: 1 });
        assert_eq!(first.sides[1], TimelineCount { bytes: 2, forwarded: 2, chunks: 1, partial: 0, stalled: 0 });
        assert_eq!(batch.timeline[1].sides[1].chunks, 1);

        // Blocks overwritten in the history are still counted.
        for index in 0..(SPY_HISTORY_LIMIT as u64 * 2) {
            history.push("A", 2_000 + index, &[0], Some(1));
        }
        let batch = history.after(0);
        let counted: u32 = batch.timeline.iter().map(|bucket| bucket.sides[0].chunks).sum();
        assert_eq!(counted as u64, 2 + SPY_HISTORY_LIMIT as u64 * 2);

        // Older than a minute before the newest interval is discarded.
        history.push("A", 61_000, &[0], None);
        let batch = history.after(0);
        assert_eq!(batch.timeline.first().unwrap().start_ms, 1_100);
        history.push("A", 200_000, &[0], None);
        assert_eq!(history.after(0).timeline.len(), 1);
        // A clock step back counts in the newest interval without reordering.
        history.push("B", 150_000, &[0, 0], None);
        let batch = history.after(0);
        assert_eq!(batch.timeline.len(), 1);
        assert_eq!(batch.timeline[0].sides[1].bytes, 2);
        assert!(batch.timeline.len() <= (TIMELINE_SPAN_MS / TIMELINE_BUCKET_MS) as usize);
    }

    #[test]
    fn a_fault_marks_its_interval_once() {
        let transfer = TransferState::default();
        let fault = || Fault { side: "A", operation: "read", message: "x".into() };
        transfer.fail(fault());
        transfer.fail(fault());
        let progress = transfer.progress.lock();
        let batch = progress.spy.after(0);
        assert_eq!(batch.timeline.len(), 1);
        assert!(batch.timeline[0].fault);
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
        let history = progress.spy.after(0);
        assert_eq!(history.chunks.len(), 1);
        assert_eq!(history.chunks[0].bytes, [0, 128, 255]);
        assert_eq!(history.chunks[0].forwarded, Some(2));
        let fault = progress.fault.as_ref().unwrap();
        assert_eq!((fault.side, fault.operation), ("B", "write"));
    }

    /// Native interception over two com0com pairs, without hardware:
    /// `SERIALHUB_COM0COM=COM15,COM26,CNCA0,CNCB0 cargo test ... -- --ignored native_com0com`.
    /// Order: device-side pair (SerialHub end, simulated device end), then
    /// program-side pair (SerialHub end, observed program end).
    /// Timeline over real reads on one com0com pair, listening only:
    /// `SERIALHUB_TIMELINE_PAIR=CNCA0,CNCB0 cargo test ... -- --ignored native_com0com_timeline`.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn native_com0com_timeline_counts_real_reads_per_interval() {
        use std::io::Write as _;

        let names = std::env::var("SERIALHUB_TIMELINE_PAIR").expect("SERIALHUB_TIMELINE_PAIR not set");
        let [writer, listened]: [&str; 2] = names
            .split(',')
            .map(str::trim)
            .collect::<Vec<_>>()
            .try_into()
            .expect("two port names");
        let mut writer = serialport::new(writer, 115200)
            .timeout(Duration::from_millis(100))
            .open()
            .unwrap();
        let reader = SerialConnection::open(&SerialConfig::new(listened, 115200)).unwrap();
        let transfer = Arc::new(TransferState::default());
        transfer.running.store(true, Ordering::Release);
        let (worker, start) =
            spawn_direction(reader, None::<io::Sink>, transfer.clone(), 1).unwrap();
        start.send(()).unwrap();
        let mut sent = 0;
        for burst in 0..5u8 {
            let frame = [burst; 40];
            writer.write_all(&frame).unwrap();
            sent += frame.len() as u64;
            thread::sleep(Duration::from_millis(250));
        }
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while transfer.progress.lock().directions[1].received < sent
            && std::time::Instant::now() < deadline
        {
            thread::sleep(Duration::from_millis(20));
        }
        transfer.running.store(false, Ordering::Release);
        let _ = worker.join();
        let progress = transfer.progress.lock();
        let batch = progress.spy.after(0);
        let bytes: u64 = batch.timeline.iter().map(|bucket| bucket.sides[1].bytes).sum();
        let chunks: u32 = batch.timeline.iter().map(|bucket| bucket.sides[1].chunks).sum();
        assert_eq!(bytes, sent);
        assert_eq!(chunks as usize, batch.chunks.len());
        assert!(batch.timeline.iter().all(|bucket| bucket.sides[0] == TimelineCount::default()));
        // 250 ms pauses between bursts land in separate 100 ms intervals.
        assert!(batch.timeline.len() >= 5, "{} intervals", batch.timeline.len());
        assert!(batch.timeline.windows(2).all(|pair| pair[0].start_ms < pair[1].start_ms));
        println!(
            "timeline intervals: {:?}",
            batch.timeline.iter().map(|bucket| (bucket.start_ms % 10_000, bucket.sides[1].bytes)).collect::<Vec<_>>()
        );
    }

    #[cfg(windows)]
    #[test]
    #[ignore]
    fn native_com0com_interception_forwards_and_shows_both_directions() {
        use std::io::{Read as _, Write as _};

        let names = std::env::var("SERIALHUB_COM0COM").expect("SERIALHUB_COM0COM not set");
        let [real, device, program_side, program]: [&str; 4] = names
            .split(',')
            .map(str::trim)
            .collect::<Vec<_>>()
            .try_into()
            .expect("four port names");
        let open = |name: &str| {
            serialport::new(name, 115200)
                .timeout(Duration::from_millis(100))
                .open()
                .unwrap_or_else(|error| panic!("{name}: {error}"))
        };
        let mut device = open(device);
        let mut program = open(program);
        let mut state = State::default();
        let path = std::env::temp_dir().join(format!("serialhub-intercept-{}.jsonl", uuid::Uuid::new_v4()));
        let started = state
            .start(
                SerialConfig::new(real, 115200),
                SerialConfig::new(program_side, 115200),
                Mode::Intercept,
                Some(path.to_string_lossy().into_owned()),
            )
            .unwrap();
        let id = started.id.unwrap();
        let read_exact = |port: &mut Box<dyn serialport::SerialPort>, count: usize| {
            let mut received = Vec::new();
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            while received.len() < count && std::time::Instant::now() < deadline {
                let mut buffer = [0; 256];
                match port.read(&mut buffer) {
                    Ok(read) => received.extend_from_slice(&buffer[..read]),
                    Err(error) if error.kind() == io::ErrorKind::TimedOut => {}
                    Err(error) => panic!("{error}"),
                }
            }
            received
        };
        let from_device: Vec<u8> = b"W (1) log\r\n".iter().copied().chain([0, 0x80, 0xff]).collect();
        let from_program = b"AT+GMR\r\n".to_vec();
        device.write_all(&from_device).unwrap();
        assert_eq!(read_exact(&mut program, from_device.len()), from_device);
        program.write_all(&from_program).unwrap();
        assert_eq!(read_exact(&mut device, from_program.len()), from_program);

        let snapshot = state.status();
        assert!(snapshot.running && snapshot.mode == Mode::Intercept);
        assert_eq!(snapshot.a_to_b.forwarded, from_device.len() as u64);
        assert_eq!(snapshot.b_to_a.forwarded, from_program.len() as u64);
        let batch = state.spy_traffic(&id, 0).unwrap();
        let captured = |side| {
            batch
                .chunks
                .iter()
                .filter(|chunk| chunk.side == side)
                .flat_map(|chunk| chunk.bytes.iter().copied())
                .collect::<Vec<_>>()
        };
        assert_eq!(captured("A"), from_device);
        assert_eq!(captured("B"), from_program);
        assert!(batch
            .chunks
            .iter()
            .all(|chunk| chunk.forwarded == Some(chunk.bytes.len() as u64)));
        let stopped = state.stop();
        assert!(!stopped.running);
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.lines().next().unwrap().contains("\"intercept\""));
        let _ = std::fs::remove_file(&path);
        // Both SerialHub ends are released after stopping.
        drop(open(real));
        drop(open(program_side));
    }

    /// Regression for a closed program side: `SERIALHUB_COM0COM=COM15,COM26,CNCA0,CNCB0
    /// cargo test ... -- --ignored native_com0com_closed`.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn native_com0com_closed_program_side_keeps_the_session() {
        use std::io::{Read as _, Write as _};

        let names = std::env::var("SERIALHUB_COM0COM").expect("SERIALHUB_COM0COM not set");
        let [real, device, program_side, program]: [&str; 4] = names
            .split(',')
            .map(str::trim)
            .collect::<Vec<_>>()
            .try_into()
            .expect("four port names");
        let open = |name: &str| {
            serialport::new(name, 115200)
                .timeout(Duration::from_millis(100))
                .open()
                .unwrap_or_else(|error| panic!("{name}: {error}"))
        };
        let mut device = open(device);
        let mut state = State::default();
        state
            .start(
                SerialConfig::new(real, 115200),
                SerialConfig::new(program_side, 115200),
                Mode::Intercept,
                None,
            )
            .unwrap();
        // Nobody has the program end open: the boot log cannot be delivered.
        device.write_all(&[0x41; 1024]).unwrap();
        thread::sleep(Duration::from_millis(800));
        let snapshot = state.status();
        assert!(snapshot.running, "session must survive a closed peer");
        assert!(snapshot.fault.is_none());
        assert_eq!(snapshot.a_to_b.received, 1024);
        assert!(snapshot.a_to_b.forwarded < 1024);
        assert!(snapshot.a_to_b.stalled_writes > 0);
        // Once the program opens its end, later bytes flow normally.
        let mut program = open(program);
        let mut stale = [0; 4096];
        let _ = program.read(&mut stale);
        thread::sleep(Duration::from_millis(100));
        let _ = program.read(&mut stale);
        let forwarded_before = state.status().a_to_b.forwarded;
        device.write_all(b"ready\r\n").unwrap();
        let mut received = Vec::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while !received.ends_with(b"ready\r\n") && std::time::Instant::now() < deadline {
            let mut buffer = [0; 256];
            if let Ok(count) = program.read(&mut buffer) {
                received.extend_from_slice(&buffer[..count]);
            }
        }
        assert!(received.ends_with(b"ready\r\n"), "{received:?}");
        assert_eq!(state.status().a_to_b.forwarded, forwarded_before + 7);
        state.stop();
    }

    #[test]
    fn traffic_follows_the_session_id_in_every_mode() {
        let mut state = State::default();
        for mode in [Mode::Bridge, Mode::Intercept, Mode::Spy] {
            state.snapshot = Snapshot {
                id: Some("current".into()),
                mode,
                ..Snapshot::default()
            };
            state.spy.push("A", 1, &[1, 2], Some(2));
            assert_eq!(state.spy_traffic("current", 0).unwrap().chunks.len(), 1);
            assert_eq!(state.spy_traffic("old", 0).err().as_deref(), Some("bridge_stale"));
            state.spy = SpyHistory::default();
        }
        assert_eq!(
            serde_json::to_value(Mode::Intercept).unwrap(),
            serde_json::json!("intercept")
        );
    }

    #[test]
    fn a_stalled_target_discards_the_block_without_ending_the_session() {
        struct Stalled;
        impl Write for Stalled {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                Ok(0)
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let transfer = Arc::new(TransferState::default());
        transfer.running.store(true, Ordering::Release);
        let (send, receive) = mpsc::channel();
        let (worker, start) =
            spawn_direction(Input(receive), Some(Stalled), transfer.clone(), 0).unwrap();
        start.send(()).unwrap();
        send.send(vec![1, 2, 3]).unwrap();
        send.send(vec![4]).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while transfer.progress.lock().directions[0].stalled_writes < 2 {
            assert!(std::time::Instant::now() < deadline);
            thread::sleep(Duration::from_millis(5));
        }
        assert!(transfer.running.load(Ordering::Acquire));
        transfer.running.store(false, Ordering::Release);
        worker.join().unwrap();
        drop(send);
        let progress = transfer.progress.lock();
        assert!(progress.fault.is_none());
        assert_eq!(progress.directions[0].received, 4);
        assert_eq!(progress.directions[0].forwarded, 0);
        let history = progress.spy.after(0);
        assert!(history.chunks.iter().all(|chunk| chunk.forwarded == Some(0)));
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
