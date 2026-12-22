//! Reopening a monitor port that was lost (unplugged, reset, reflashed).
//!
//! The loop only reopens the same port name with the same parameters, waits for
//! the name to be listed again, backs off between failed opens and gives up at
//! a deadline. Cancellation is a flag checked between short sleeps; an open in
//! progress is not interrupted (blocking I/O), so cancel latency is bounded by
//! one open attempt.
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// How long a lost port is waited for before giving up.
pub const RECONNECT_WINDOW: Duration = Duration::from_secs(5 * 60);
/// Pause while the port is absent from the list.
pub const PRESENCE_POLL: Duration = Duration::from_millis(500);
const BACKOFF: [Duration; 4] = [
    Duration::from_millis(500),
    Duration::from_secs(1),
    Duration::from_secs(2),
    Duration::from_secs(5),
];
const SLICE: Duration = Duration::from_millis(50);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReconnectInfo {
    pub port_name: String,
    /// Open attempts made so far.
    pub attempt: u32,
    /// Unix time in milliseconds when the attempt window closes.
    pub deadline_ms: u64,
}

impl ReconnectInfo {
    pub fn new(port_name: String, window: Duration) -> Self {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        Self {
            port_name,
            attempt: 0,
            deadline_ms: (now + window).as_millis() as u64,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    Connected,
    Retry,
    /// Stop trying, with the reason shown to the user.
    Abort(String),
    /// The attempt found the reconnection already cancelled or replaced.
    Superseded,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Connected,
    Cancelled,
    Expired,
    Aborted(String),
}

pub fn backoff(failures: u32) -> Duration {
    BACKOFF[(failures as usize).min(BACKOFF.len() - 1)]
}

/// Sleeps in slices; returns false when cancelled meanwhile.
pub fn pause(cancel: &AtomicBool, total: Duration, sleep: &mut impl FnMut(Duration)) -> bool {
    let mut left = total;
    while !left.is_zero() {
        if cancel.load(Ordering::Acquire) {
            return false;
        }
        let step = left.min(SLICE);
        sleep(step);
        left -= step;
    }
    !cancel.load(Ordering::Acquire)
}

/// `present` checks the port list; `attempt(n)` makes the n-th open attempt.
pub fn run(
    cancel: &AtomicBool,
    deadline: Instant,
    mut now: impl FnMut() -> Instant,
    mut present: impl FnMut() -> bool,
    mut attempt: impl FnMut(u32) -> Step,
    mut sleep: impl FnMut(Duration),
) -> Outcome {
    let mut attempts = 0u32;
    loop {
        if cancel.load(Ordering::Acquire) {
            return Outcome::Cancelled;
        }
        if now() >= deadline {
            return Outcome::Expired;
        }
        let wait = if present() {
            attempts += 1;
            match attempt(attempts) {
                Step::Connected => return Outcome::Connected,
                Step::Abort(reason) => return Outcome::Aborted(reason),
                Step::Superseded => return Outcome::Cancelled,
                Step::Retry => backoff(attempts - 1),
            }
        } else {
            PRESENCE_POLL
        };
        if !pause(cancel, wait, &mut sleep) {
            return Outcome::Cancelled;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn waits_for_the_port_then_backs_off_between_failed_opens() {
        let elapsed = Cell::new(Duration::ZERO);
        let start = Instant::now();
        let cancel = AtomicBool::new(false);
        let polls = Cell::new(0);
        let mut attempts = Vec::new();
        let outcome = run(
            &cancel,
            start + RECONNECT_WINDOW,
            || start + elapsed.get(),
            || { polls.set(polls.get() + 1); polls.get() > 2 },
            |n| {
                attempts.push(elapsed.get().as_millis());
                if n == 3 { Step::Connected } else { Step::Retry }
            },
            |step| elapsed.set(elapsed.get() + step),
        );
        assert_eq!(outcome, Outcome::Connected);
        // Two absent polls (500 ms each), then 500 ms and 1 s backoff.
        assert_eq!(attempts, vec![1000, 1500, 2500]);
        assert_eq!(backoff(10), Duration::from_secs(5));
    }

    #[test]
    fn gives_up_at_the_deadline_and_reports_aborts() {
        let elapsed = Cell::new(Duration::ZERO);
        let start = Instant::now();
        let cancel = AtomicBool::new(false);
        let outcome = run(&cancel, start + Duration::from_secs(3), || start + elapsed.get(),
            || false, |_| Step::Retry, |step| elapsed.set(elapsed.get() + step));
        assert_eq!(outcome, Outcome::Expired);
        assert!(elapsed.get() >= Duration::from_secs(3) && elapsed.get() < Duration::from_millis(3600));

        let outcome = run(&cancel, start + RECONNECT_WINDOW, Instant::now, || true,
            |_| Step::Abort("ponte ativa".into()), |_| {});
        assert_eq!(outcome, Outcome::Aborted("ponte ativa".into()));
    }

    #[test]
    fn cancellation_stops_waits_and_attempts() {
        let cancel = AtomicBool::new(false);
        let mut sleeps = 0;
        let outcome = run(&cancel, Instant::now() + RECONNECT_WINDOW, Instant::now, || false, |_| Step::Retry,
            |_| { sleeps += 1; if sleeps == 3 { cancel.store(true, Ordering::Release); } });
        assert_eq!(outcome, Outcome::Cancelled);
        assert_eq!(sleeps, 3, "the wait ends at the next slice");

        let cancel = AtomicBool::new(false);
        let outcome = run(&cancel, Instant::now() + RECONNECT_WINDOW, Instant::now, || true,
            |_| Step::Superseded, |_| {});
        assert_eq!(outcome, Outcome::Cancelled);

        let cancel = AtomicBool::new(true);
        let mut tried = false;
        let outcome = run(&cancel, Instant::now() + RECONNECT_WINDOW, Instant::now, || true,
            |_| { tried = true; Step::Connected }, |_| {});
        assert_eq!(outcome, Outcome::Cancelled);
        assert!(!tried);
    }
}
