//! Per-device callback mailbox. Old device callbacks cannot poison a replacement.
use std::sync::{Arc, Mutex};

#[derive(Clone, Default)]
pub(crate) struct GpuHealth(Arc<Mutex<Option<String>>>);
impl GpuHealth {
    pub fn fail(&self, error: String) {
        let mut state = self.0.lock().unwrap_or_else(|p| p.into_inner());
        if state.is_none() { *state = Some(error); }
    }
    pub fn error(&self) -> Option<String> {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }
}

#[derive(Default)]
pub(crate) struct RecoveryBudget { attempted: bool }
impl RecoveryBudget {
    pub fn claim(&mut self) -> bool {
        if self.attempted { false } else { self.attempted = true; true }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn callback_failure_is_sticky_and_cross_thread() {
        let health=GpuHealth::default(); let worker=health.clone();
        std::thread::spawn(move || { worker.fail("device lost".into()); worker.fail("later cleanup error".into()); }).join().unwrap();
        assert_eq!(health.error().as_deref(),Some("device lost"));
    }
    #[test]
    fn replacement_has_distinct_callback_ownership_and_bounded_recovery() {
        let old=GpuHealth::default(); let late=old.clone(); let replacement=GpuHealth::default();
        let mut budget=RecoveryBudget::default(); assert!(budget.claim());
        late.fail("late old callback".into());
        assert!(replacement.error().is_none());
        replacement.fail("new device also failed".into());
        assert!(!budget.claim()); assert!(replacement.error().is_some());
    }
}
