use super::Mode;
use parking_lot::Mutex;
use serde::Serialize;
use std::{
    fs::OpenOptions,
    io::{self, BufWriter, Write},
    sync::{mpsc, Arc},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

#[derive(Clone, Serialize)]
pub(super) struct RecordingStatus {
    path: String,
    active: bool,
    written_chunks: u64,
    dropped_chunks: u64,
    error: Option<String>,
}

#[derive(Serialize)]
pub(super) struct Chunk {
    pub received_at_ms: u64,
    pub source: &'static str,
    pub bytes: Vec<u8>,
    pub forwarded: usize,
}

enum Message {
    Chunk(Chunk),
    Finish,
}

pub(super) struct Recorder {
    tx: mpsc::SyncSender<Message>,
    status: Arc<Mutex<RecordingStatus>>,
    worker: JoinHandle<()>,
}

fn line(file: &mut impl Write, data: &impl Serialize) -> io::Result<()> {
    serde_json::to_writer(&mut *file, data)?;
    file.write_all(b"\n")
}

impl Recorder {
    pub(super) fn start(path: String, id: &str, mode: Mode, a: &str, b: &str) -> io::Result<Self> {
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        let mut file = BufWriter::new(file);
        line(
            &mut file,
            &serde_json::json!({
                "type": "session", "version": 1, "id": id, "mode": mode, "port_a": a, "port_b": b
            }),
        )?;
        file.flush()?;
        let (tx, rx) = mpsc::sync_channel(256);
        let status = Arc::new(Mutex::new(RecordingStatus {
            path,
            active: true,
            written_chunks: 0,
            dropped_chunks: 0,
            error: None,
        }));
        let report = status.clone();
        let worker = thread::Builder::new()
            .name("serial-traffic-recorder".into())
            .spawn(move || {
                let result = (|| -> io::Result<()> {
                    #[derive(Serialize)]
                    struct Record {
                        #[serde(rename = "type")]
                        kind: &'static str,
                        #[serde(flatten)]
                        chunk: Chunk,
                    }
                let flush_interval = Duration::from_millis(250);
                let mut last_flush = Instant::now();
                    loop {
                    match rx.recv_timeout(flush_interval.saturating_sub(last_flush.elapsed())) {
                            Ok(Message::Chunk(chunk)) => {
                                line(
                                    &mut file,
                                    &Record {
                                        kind: "data",
                                        chunk,
                                    },
                                )?;
                                report.lock().written_chunks += 1;
                            }
                            Ok(Message::Finish) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                                break
                            }
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                    }
                    if last_flush.elapsed() >= flush_interval {
                        file.flush()?;
                        last_flush = Instant::now();
                        }
                    }
                let status = report.lock().clone();
                line(&mut file, &serde_json::json!({
                    "type": "end", "written_chunks": status.written_chunks, "dropped_chunks": status.dropped_chunks
                }))?;
                    file.flush()
                })();
                let mut report = report.lock();
                report.active = false;
                report.error = result.err().map(|error| error.to_string());
            })?;
        Ok(Self { tx, status, worker })
    }

    pub(super) fn push(&self, chunk: Chunk) {
        if self.tx.try_send(Message::Chunk(chunk)).is_err() {
            self.status.lock().dropped_chunks += 1;
        }
    }

    pub(super) fn status(&self) -> RecordingStatus {
        self.status.lock().clone()
    }

    pub(super) fn finish(self) -> RecordingStatus {
        let _ = self.tx.send(Message::Finish);
        if self.worker.join().is_err() {
            let mut report = self.status.lock();
            report.active = false;
            report.error = Some("Serial recorder stopped unexpectedly".into());
        }
        self.status.lock().clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recording_preserves_binary_blocks_and_never_replaces_a_file() {
        let path =
            std::env::temp_dir().join(format!("serialhub-rec-test-{}.jsonl", uuid::Uuid::new_v4()));
        let filename = path.to_str().unwrap().to_owned();
        let recorder =
            Recorder::start(filename.clone(), "fixture", Mode::Bridge, "A1", "B1").unwrap();
        assert_eq!(
            Recorder::start(filename, "other", Mode::Spy, "X", "Y")
                .err()
                .unwrap()
                .kind(),
            io::ErrorKind::AlreadyExists
        );
        recorder.push(Chunk {
            received_at_ms: 123,
            source: "A",
            bytes: vec![0, 128, 255],
            forwarded: 2,
        });
        let status = recorder.finish();
        assert!(!status.active);
        assert_eq!(status.written_chunks, 1);
        assert!(status.error.is_none());
        let contents = std::fs::read_to_string(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        let rows: Vec<serde_json::Value> = contents
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(rows[0]["id"], "fixture");
        assert_eq!(rows[0]["mode"], "bridge");
        assert_eq!(rows[1]["bytes"], serde_json::json!([0, 128, 255]));
        assert_eq!(rows[1]["forwarded"], 2);
        assert_eq!(rows[1]["received_at_ms"], 123);
        assert_eq!(rows[2]["type"], "end");
        assert_eq!(rows[2]["written_chunks"], 1);
    }
}
