//! CPU-only host admission; this module owns no window, timer, surface, or GPU handles.
//!
//! Call `next_tick` from the host's scheduling callback and after context changes.
//! Its `redraw` flag only requests an OS redraw: every `RedrawRequested`, including
//! unsolicited ones, must pass `allow_redraw` before uploads, acquisition or encoding.
//! Feed the same current context to both methods. `drawable` means nonoccluded and
//! nonzero size; `surface_present` means a usable host surface exists.
//! Supply monotonically nondecreasing times; no wall clock is read internally.

use std::time::{Duration, Instant};

pub const BACKGROUND_UPDATE_INTERVAL: Duration = Duration::from_nanos(33_333_333);
pub const BACKGROUND_REDRAW_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    Suspended,
    Hidden,
    Background,
    Foreground,
}

impl Mode {
    fn new(focused: bool, drawable: bool, surface_present: bool) -> Self {
        if !surface_present {
            Self::Suspended
        } else if !drawable {
            Self::Hidden
        } else if focused {
            Self::Foreground
        } else {
            Self::Background
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TickDecision {
    /// Admit one CPU simulation update, never accumulated catch-up updates.
    pub update: bool,
    /// Request a redraw; this does not reserve or consume redraw admission.
    pub redraw: bool,
    /// Next simulation/render wakeup. None means external foreground pacing or suspension.
    pub next_deadline: Option<Instant>,
}

#[derive(Debug, Default)]
pub struct FramePacing {
    tick_mode: Option<Mode>,
    next_update: Option<Instant>,
    redraw_mode: Option<Mode>,
    next_redraw: Option<Instant>,
}

impl FramePacing {
    /// Observe current context and admit at most one update. Foreground admission
    /// is unrestricted; retain existing external vsync rather than adding a timer.
    /// Hidden apps keep CPU simulation at 30 Hz, but absent surfaces suspend all work.
    /// Context transitions admit an immediate update (and visible redraw request).
    /// Deadlines rebase on actual admission time, so stalls cannot create debt bursts.
    pub fn next_tick(
        &mut self,
        now: Instant,
        focused: bool,
        drawable: bool,
        surface_present: bool,
    ) -> TickDecision {
        let mode = Mode::new(focused, drawable, surface_present);
        if self.tick_mode != Some(mode) {
            self.tick_mode = Some(mode);
            self.next_update = None;
        }
        // Hidden windows need not receive redraw events. Observe their transitions
        // here as well so a subsequent restore cannot retain an old render budget.
        if self.redraw_mode != Some(mode) {
            self.redraw_mode = Some(mode);
            self.next_redraw = None;
        }
        if mode == Mode::Suspended {
            return TickDecision {
                update: false,
                redraw: false,
                next_deadline: None,
            };
        }
        let update = mode == Mode::Foreground
            || self.next_update.map_or(true, |deadline| now >= deadline);
        if update {
            self.next_update = if mode == Mode::Foreground {
                None
            } else {
                Some(now + BACKGROUND_UPDATE_INTERVAL)
            };
        }
        let redraw = match mode {
            Mode::Foreground => true,
            Mode::Background => self.next_redraw.map_or(true, |deadline| now >= deadline),
            Mode::Hidden | Mode::Suspended => false,
        };
        // A redraw deadline can fall between simulation ticks. A due request has
        // no timer debt: wait for its OS callback or the next simulation wakeup.
        let next_deadline = if mode == Mode::Background {
            match (
                self.next_update,
                self.next_redraw.filter(|deadline| *deadline > now),
            ) {
                (Some(update), Some(redraw)) => Some(update.min(redraw)),
                (update, _) => update,
            }
        } else {
            self.next_update
        };
        TickDecision {
            update,
            redraw,
            next_deadline,
        }
    }

    /// Consume one render admission, not a simulation tick. Call immediately before
    /// any GPU frame work, even for unsolicited OS redraws. Hidden/no-surface calls
    /// always reject; focused visible calls always admit. Observe context changes
    /// here too, so restoration works regardless of event callback ordering.
    pub fn allow_redraw(
        &mut self,
        now: Instant,
        focused: bool,
        drawable: bool,
        surface_present: bool,
    ) -> bool {
        let mode = Mode::new(focused, drawable, surface_present);
        if self.redraw_mode != Some(mode) {
            self.redraw_mode = Some(mode);
            self.next_redraw = None;
        }
        match mode {
            Mode::Suspended | Mode::Hidden => false,
            Mode::Foreground => true,
            Mode::Background => {
                if self.next_redraw.is_some_and(|deadline| now < deadline) {
                    return false;
                }
                self.next_redraw = Some(now + BACKGROUND_REDRAW_INTERVAL);
                true
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(base: Instant, millis: u64) -> Instant {
        base + Duration::from_millis(millis)
    }

    #[test]
    fn independent_background_intervals_and_exact_deadlines() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        let first = pacing.next_tick(now, false, true, true);
        assert!(first.update && first.redraw);
        assert_eq!(first.next_deadline, Some(now + BACKGROUND_UPDATE_INTERVAL));
        assert!(pacing.allow_redraw(now, false, true, true));
        let before = now + BACKGROUND_UPDATE_INTERVAL - Duration::from_nanos(1);
        assert!(!pacing.next_tick(before, false, true, true).update);
        let second = pacing.next_tick(now + BACKGROUND_UPDATE_INTERVAL, false, true, true);
        assert!(second.update);
        assert!(!second.redraw);
        assert!(!pacing.allow_redraw(at(now, 99), false, true, true));
        assert!(pacing.allow_redraw(at(now, 100), false, true, true));
    }

    #[test]
    fn foreground_is_unrestricted_without_timer() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        for _ in 0..10 {
            assert_eq!(pacing.next_tick(now, true, true, true), TickDecision {
                update: true, redraw: true, next_deadline: None,
            });
            assert!(pacing.allow_redraw(now, true, true, true));
        }
    }

    #[test]
    fn focus_transitions_are_immediate_and_restart_background_budget() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        pacing.next_tick(now, false, true, true);
        assert!(pacing.allow_redraw(now, false, true, true));
        let focused = pacing.next_tick(at(now, 1), true, true, true);
        assert!(focused.update && focused.redraw);
        assert_eq!(focused.next_deadline, None);
        assert!(pacing.allow_redraw(at(now, 1), true, true, true));
        let background = pacing.next_tick(at(now, 2), false, true, true);
        assert!(background.update && background.redraw);
        assert!(pacing.allow_redraw(at(now, 2), false, true, true));
        assert!(!pacing.allow_redraw(at(now, 3), false, true, true));
    }

    #[test]
    fn hidden_never_admits_gpu_work_even_when_focused() {
        let now = Instant::now();
        for focused in [false, true] {
            let mut pacing = FramePacing::default();
            let hidden = pacing.next_tick(now, focused, false, true);
            assert!(hidden.update);
            assert!(!hidden.redraw);
            assert_eq!(hidden.next_deadline, Some(now + BACKGROUND_UPDATE_INTERVAL));
            for millis in [0, 1, 50, 100, 10_000] {
                assert!(!pacing.allow_redraw(at(now, millis), focused, false, true));
                assert!(!pacing.next_tick(at(now, millis), focused, false, true).redraw);
            }
        }
    }

    #[test]
    fn zero_surface_has_no_work_or_wakeup_for_any_context() {
        let now = Instant::now();
        for focused in [false, true] {
            for drawable in [false, true] {
                let mut pacing = FramePacing::default();
                assert_eq!(pacing.next_tick(now, focused, drawable, false), TickDecision {
                    update: false, redraw: false, next_deadline: None,
                });
                assert!(!pacing.allow_redraw(now, focused, drawable, false));
            }
        }
        assert!(!std::mem::needs_drop::<FramePacing>());
    }

    #[test]
    fn restoration_before_old_deadline_is_immediate() {
        let now = Instant::now();
        for (drawable, surface) in [(false, true), (true, false), (false, false)] {
            let mut pacing = FramePacing::default();
            pacing.next_tick(now, false, true, true);
            assert!(pacing.allow_redraw(now, false, true, true));
            pacing.next_tick(at(now, 1), false, drawable, surface);
            assert!(!pacing.allow_redraw(at(now, 1), false, drawable, surface));
            let restored = pacing.next_tick(at(now, 2), false, true, true);
            assert!(restored.update && restored.redraw);
            assert!(pacing.allow_redraw(at(now, 2), false, true, true));
        }
    }

    #[test]
    fn redraw_guard_does_not_consume_simulation_or_change_tick_deadline() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        assert!(pacing.allow_redraw(now, false, true, true));
        let first = pacing.next_tick(now, false, true, true);
        assert!(first.update);
        assert!(!first.redraw);
        for millis in [1, 2, 10, 20, 30] {
            assert!(!pacing.allow_redraw(at(now, millis), false, true, true));
        }
        let due = pacing.next_tick(now + BACKGROUND_UPDATE_INTERVAL, false, true, true);
        assert!(due.update);
        assert_eq!(due.next_deadline, Some(now + BACKGROUND_UPDATE_INTERVAL * 2));
    }

    #[test]
    fn long_gap_never_accumulates_update_or_redraw_debt() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        pacing.next_tick(now, false, true, true);
        pacing.allow_redraw(now, false, true, true);
        let later = at(now, 60_000);
        let tick = pacing.next_tick(later, false, true, true);
        assert!(tick.update && tick.redraw);
        assert_eq!(tick.next_deadline, Some(later + BACKGROUND_UPDATE_INTERVAL));
        assert!(pacing.allow_redraw(later, false, true, true));
        for _ in 0..20 {
            assert!(!pacing.next_tick(later, false, true, true).update);
            assert!(!pacing.allow_redraw(later, false, true, true));
        }
    }

    #[test]
    fn irregular_callbacks_rebase_on_actual_admission() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        let mut updates = Vec::new();
        let mut redraws = Vec::new();
        for millis in [0, 5, 34, 35, 70, 99, 105, 106, 140, 190, 205, 240] {
            let time = at(now, millis);
            let tick = pacing.next_tick(time, false, true, true);
            if tick.update { updates.push(millis); }
            if pacing.allow_redraw(time, false, true, true) { redraws.push(millis); }
            assert!(tick.next_deadline.unwrap() > time);
        }
        assert_eq!(updates, [0, 34, 70, 105, 140, 190, 240]);
        assert_eq!(redraws, [0, 105, 205]);
    }

    #[test]
    fn request_hint_does_not_consume_os_redraw_admission() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        assert!(pacing.next_tick(now, false, true, true).redraw);
        assert!(pacing.allow_redraw(at(now, 1), false, true, true));
        assert!(!pacing.allow_redraw(at(now, 2), false, true, true));
        assert!(!pacing.next_tick(at(now, 34), false, true, true).redraw);
    }

    #[test]
    fn restoration_needs_no_redraw_callback_while_hidden() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        pacing.next_tick(now, false, true, true);
        assert!(pacing.allow_redraw(now, false, true, true));
        pacing.next_tick(at(now, 1), false, false, true);
        let restored = pacing.next_tick(at(now, 2), false, true, true);
        assert!(restored.update && restored.redraw);
        assert!(pacing.allow_redraw(at(now, 2), false, true, true));
    }

    #[test]
    fn guard_first_restore_is_not_double_admitted_by_tick() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        pacing.next_tick(now, false, false, true);
        assert!(!pacing.allow_redraw(now, false, false, true));
        assert!(pacing.allow_redraw(at(now, 1), false, true, true));
        let restored = pacing.next_tick(at(now, 1), false, true, true);
        assert!(restored.update);
        assert!(!restored.redraw);
        assert!(!pacing.allow_redraw(at(now, 1), false, true, true));
    }

    #[test]
    fn render_timer_between_ticks_does_not_consume_simulation() {
        let now = Instant::now();
        let mut pacing = FramePacing::default();
        pacing.next_tick(now, false, true, true);
        assert!(pacing.allow_redraw(now, false, true, true));
        pacing.next_tick(now + BACKGROUND_UPDATE_INTERVAL, false, true, true);
        pacing.next_tick(now + BACKGROUND_UPDATE_INTERVAL * 2, false, true, true);
        let third = pacing.next_tick(now + BACKGROUND_UPDATE_INTERVAL * 3, false, true, true);
        assert!(third.update);
        assert!(!third.redraw);
        assert_eq!(third.next_deadline, Some(at(now, 100)));
        let render_only = pacing.next_tick(at(now, 100), false, true, true);
        assert!(!render_only.update);
        assert!(render_only.redraw);
        assert_eq!(render_only.next_deadline, Some(now + BACKGROUND_UPDATE_INTERVAL * 4));
        assert!(pacing.allow_redraw(at(now, 100), false, true, true));
        assert!(pacing.next_tick(now + BACKGROUND_UPDATE_INTERVAL * 4, false, true, true).update);
    }
}
