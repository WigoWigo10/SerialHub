//! Backend-only ownership and cancellation of serial reader threads.
use serde::Serialize;
use serialhub_core::{SerialConfig, SerialConnection};
use std::io::{self, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::sync::{mpsc, Mutex};
use std::thread::JoinHandle;

mod batch;
pub mod reconnect;

use reconnect::ReconnectInfo;

#[derive(Default)]
pub struct SerialSession {
    pub connection: Option<SerialConnection>,
    pub running: Arc<AtomicBool>,
    pub workers: Vec<JoinHandle<()>>,
    revision: u64,
    session_id: u64,
    port_name: Option<String>,
    error: Option<String>,
    /// Parameters of the current or last opened port, reused to reopen it.
    pub config: Option<SerialConfig>,
    reconnecting: Option<ReconnectInfo>,
    reconnect_cancel: Option<Arc<AtomicBool>>,
    reconnect_worker: Option<JoinHandle<()>>,
    /// Reconnect worker cancelled by `stop`, joined by the caller after unlocking.
    retired_reconnect: Option<JoinHandle<()>>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ConnectionSnapshot {
    pub revision: u64,
    pub session_id: u64,
    pub connected: bool,
    pub port_name: Option<String>,
    pub error: Option<String>,
    /// Present while a lost port is being reopened.
    pub reconnecting: Option<ReconnectInfo>,
}

pub enum SessionFailure {
    Fatal {
        running: Arc<AtomicBool>,
        error: String,
    },
    Shutdown,
    #[cfg(test)]
    Barrier(mpsc::Sender<()>),
}

impl SerialSession {
    pub fn start(
        &mut self,
        connection: SerialConnection,
        port_name: String,
    ) -> Result<Arc<AtomicBool>, String> {
        // Not `stop`: the reconnect worker itself starts sessions.
        self.stop_reader()?;
        self.running = Arc::new(AtomicBool::new(true));
        self.connection = Some(connection);
        self.port_name = Some(port_name);
        self.error = None;
        self.revision += 1;
        self.session_id += 1;
        Ok(self.running.clone())
    }

    pub fn snapshot(&self) -> ConnectionSnapshot {
        ConnectionSnapshot {
            revision: self.revision,
            session_id: self.session_id,
            connected: self.connection.is_some(),
            port_name: self.port_name.clone(),
            error: self.error.clone(),
            reconnecting: self.reconnecting.clone(),
        }
    }

    /// Marks a reconnection as running. The caller spawns the worker and
    /// stores it with `set_reconnect_worker`.
    pub fn begin_reconnect(&mut self, info: ReconnectInfo) -> Arc<AtomicBool> {
        self.cancel_reconnect();
        let cancel = Arc::new(AtomicBool::new(false));
        self.reconnecting = Some(info);
        self.reconnect_cancel = Some(cancel.clone());
        self.revision += 1;
        cancel
    }

    /// Worker of a reconnection ended by `stop`; join it without the lock.
    pub fn take_retired_reconnect(&mut self) -> Option<JoinHandle<()>> {
        self.retired_reconnect.take()
    }

    pub fn set_reconnect_worker(&mut self, worker: JoinHandle<()>) {
        self.reconnect_worker = Some(worker);
    }

    /// True while `cancel` belongs to the running reconnection.
    pub fn reconnect_current(&self, cancel: &Arc<AtomicBool>) -> bool {
        self.reconnect_cancel.as_ref().is_some_and(|current| Arc::ptr_eq(current, cancel))
            && !cancel.load(Ordering::Acquire)
    }

    /// Records the attempt number shown to the user.
    pub fn note_reconnect_attempt(&mut self, attempt: u32) -> Option<ConnectionSnapshot> {
        let info = self.reconnecting.as_mut()?;
        info.attempt = attempt;
        self.revision += 1;
        Some(self.snapshot())
    }

    /// Ends the reconnection owned by `cancel` (success clears it; failure sets
    /// `error`). Stale workers get `None`.
    pub fn finish_reconnect(
        &mut self,
        cancel: &Arc<AtomicBool>,
        error: Option<String>,
    ) -> Option<ConnectionSnapshot> {
        if !self.reconnect_current(cancel) {
            return None;
        }
        self.reconnecting = None;
        self.reconnect_cancel = None;
        if error.is_some() {
            self.error = error;
        }
        self.revision += 1;
        Some(self.snapshot())
    }

    /// Cancels a running reconnection. The worker locks this session, so the
    /// returned handle must be joined after the lock is released.
    pub fn cancel_reconnect(&mut self) -> Option<JoinHandle<()>> {
        if let Some(cancel) = self.reconnect_cancel.take() {
            cancel.store(true, Ordering::Release);
        }
        if self.reconnecting.take().is_some() {
            self.revision += 1;
        }
        self.reconnect_worker.take()
    }

    pub fn fail_if_current(
        &mut self,
        running: &Arc<AtomicBool>,
        error: String,
    ) -> Option<ConnectionSnapshot> {
        if !Arc::ptr_eq(&self.running, running) || self.connection.is_none() {
            return None;
        }
        let stopped = self.stop();
        self.error = Some(match stopped {
            Ok(()) => error,
            Err(join_error) => format!("{error}; {join_error}"),
        });
        Some(self.snapshot())
    }

    /// Call while holding the session mutex. Workers must not lock that mutex.
    /// Cancel further reads, then join the worker after it drains accepted events.
    /// Also ends a pending reconnection. Its worker locks this session, so it
    /// is kept for `take_retired_reconnect` instead of joined here.
    pub fn stop(&mut self) -> Result<(), String> {
        let reconnecting = self.reconnecting.is_some();
        if let Some(worker) = self.cancel_reconnect() {
            self.retired_reconnect = Some(worker);
        }
        if reconnecting {
            self.error = None;
        }
        self.stop_reader()
    }

    /// Ends the reader only; a reconnection in progress keeps running.
    pub fn stop_reader(&mut self) -> Result<(), String> {
        let changed =
            self.connection.is_some() || !self.workers.is_empty() || self.port_name.is_some();
        self.running.store(false, Ordering::Release);
        let mut panicked = false;
        for worker in self.workers.drain(..) {
            if worker.join().is_err() {
                panicked = true;
            }
        }
        self.connection.take();
        self.port_name = None;
        if changed {
            self.revision += 1;
            self.error = None;
        }
        if panicked {
            Err("Thread Serial encerrada com falha".into())
        } else {
            Ok(())
        }
    }
}

/// A supervisor, never a session worker: safe to join the failed reader here.
/// Notifications are emitted while the session lock still orders transitions.
#[cfg(test)]
pub fn spawn_failure_supervisor(
    session: Arc<Mutex<SerialSession>>,
    failures: mpsc::Receiver<SessionFailure>,
    mut notify: impl FnMut(ConnectionSnapshot) + Send + 'static,
) -> io::Result<JoinHandle<()>> {
    spawn_failure_supervisor_with(session, failures, move |_, snapshot| notify(snapshot))
}

/// Like `spawn_failure_supervisor`, with the locked session available so a
/// reconnection can start in the same transition as the failure.
pub fn spawn_failure_supervisor_with(
    session: Arc<Mutex<SerialSession>>,
    failures: mpsc::Receiver<SessionFailure>,
    mut notify: impl FnMut(&mut SerialSession, ConnectionSnapshot) + Send + 'static,
) -> io::Result<JoinHandle<()>> {
    std::thread::Builder::new()
        .name("serial-cleanup".into())
        .spawn(move || {
            while let Ok(message) = failures.recv() {
                match message {
                    SessionFailure::Shutdown => break,
                    #[cfg(test)]
                    SessionFailure::Barrier(done) => {
                        let _ = done.send(());
                    }
                    SessionFailure::Fatal { running, error } => {
                        let mut session = session
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        if let Some(snapshot) = session.fail_if_current(&running, error) {
                            notify(&mut session, snapshot);
                        }
                    }
                }
            }
        })
}

pub fn transient_error(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
    )
}

/// The caller owns/drops the clone; only fatal failures reach the supervisor.
pub fn read_loop(
    mut reader: impl Read,
    running: &AtomicBool,
    mut receive: impl FnMut(&[u8]) -> Result<(), String>,
) -> Result<(), String> {
    let mut buffer = [0u8; 1024];
    while running.load(Ordering::Acquire) {
        let result = reader.read(&mut buffer);
        if !running.load(Ordering::Acquire) {
            break;
        }
        match result {
            Ok(count) if count > 0 => receive(&buffer[..count])?,
            Ok(_) => {}
            Err(error) if transient_error(&error) => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

pub fn spawn_reader(
    reader: SerialConnection,
    running: Arc<AtomicBool>,
    failures: mpsc::Sender<SessionFailure>,
    record: impl FnMut(&[u8]) + Send + 'static,
    emit: impl FnMut(&[u8]) -> Result<(), String> + Send + 'static,
) -> io::Result<JoinHandle<()>> {
    std::thread::Builder::new()
        .name("serial-reader".into())
        .spawn(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                batch::run(reader, &running, record, emit)
            }));
            let error = match result {
                Ok(result) => result.err(),
                Err(_) => Some("Thread Serial encerrada com falha".into()),
            };
            if let Some(error) = error {
                let _ = failures.send(SessionFailure::Fatal {
                    running: running.clone(),
                    error,
                });
            }
            running.store(false, Ordering::Release);
        })
}

impl Drop for SerialSession {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn stop_waits_for_reader_exit_and_is_idempotent() {
        let mut session = SerialSession::default();
        session.running = Arc::new(AtomicBool::new(true));
        let running = session.running.clone();
        let (entered, ready) = mpsc::channel();
        let (exited, done) = mpsc::channel();
        struct ReaderHandle(mpsc::Sender<()>);
        impl Drop for ReaderHandle {
            fn drop(&mut self) {
                let _ = self.0.send(());
            }
        }
        session.workers.push(thread::spawn(move || {
            let _handle = ReaderHandle(exited);
            entered.send(()).unwrap();
            while running.load(Ordering::Acquire) {
                thread::park_timeout(Duration::from_millis(1));
            }
        }));
        ready.recv_timeout(Duration::from_secs(1)).unwrap();
        session.stop().unwrap();
        done.try_recv().unwrap();
        assert!(session.workers.is_empty());
        assert!(!session.running.load(Ordering::Acquire));
        session.stop().unwrap();
    }

    #[test]
    fn stop_joins_remaining_workers_even_after_one_panics() {
        let mut session = SerialSession::default();
        let (exited, done) = mpsc::channel();
        session
            .workers
            .push(thread::spawn(|| panic!("simulated reader failure")));
        session
            .workers
            .push(thread::spawn(move || exited.send(()).unwrap()));
        assert!(session.stop().is_err());
        done.try_recv().unwrap();
        assert!(session.workers.is_empty());
        assert!(session.connection.is_none());
    }

    fn info(port: &str) -> ReconnectInfo {
        ReconnectInfo::new(port.into(), reconnect::RECONNECT_WINDOW)
    }

    #[test]
    fn reconnect_state_is_published_and_owned_by_its_cancel_flag() {
        let mut session = SerialSession::default();
        let before = session.snapshot().revision;
        let first = session.begin_reconnect(info("COM58"));
        let snapshot = session.snapshot();
        assert!(snapshot.revision > before);
        assert_eq!(snapshot.reconnecting.as_ref().unwrap().port_name, "COM58");
        assert!(!snapshot.connected);

        let attempt = session.note_reconnect_attempt(3).unwrap();
        assert_eq!(attempt.reconnecting.unwrap().attempt, 3);
        assert!(attempt.revision > snapshot.revision);

        // A replaced reconnection cannot finish or alter the new one.
        let second = session.begin_reconnect(info("COM58"));
        assert!(first.load(Ordering::Acquire), "the replaced worker is told to stop");
        assert!(session.finish_reconnect(&first, Some("old".into())).is_none());
        assert!(session.snapshot().reconnecting.is_some());

        let failed = session.finish_reconnect(&second, Some("abandonada".into())).unwrap();
        assert!(failed.reconnecting.is_none());
        assert_eq!(failed.error.as_deref(), Some("abandonada"));
        assert!(session.finish_reconnect(&second, None).is_none(), "finishes once");
    }

    #[test]
    fn stop_and_cancel_end_the_reconnection_and_hand_back_its_worker() {
        let mut session = SerialSession::default();
        let cancel = session.begin_reconnect(info("COM7"));
        let flag = cancel.clone();
        session.set_reconnect_worker(thread::spawn(move || {
            while !flag.load(Ordering::Acquire) {
                thread::park_timeout(Duration::from_millis(1));
            }
        }));
        session.stop().unwrap();
        assert!(cancel.load(Ordering::Acquire));
        assert!(session.snapshot().reconnecting.is_none());
        assert!(session.snapshot().error.is_none(), "a user stop clears the loss message");
        session.take_retired_reconnect().expect("worker kept for joining").join().unwrap();
        assert!(session.take_retired_reconnect().is_none());

        let cancel = session.begin_reconnect(info("COM7"));
        let revision = session.snapshot().revision;
        assert!(session.cancel_reconnect().is_none(), "no worker was stored");
        assert!(cancel.load(Ordering::Acquire));
        assert!(session.snapshot().revision > revision);
        assert!(!session.reconnect_current(&cancel));
    }

}

#[cfg(test)]
mod failure_tests;
