//! Host-independent touch intents. All geometry is in logical points, with Y down.
//! The host assigns globally unique live IDs and decides admission/zone on start.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TouchZone {
    Movement,
    Look,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TouchLayout {
    pub start_y: f64,
    pub end_y: f64,
    pub center_y: f64,
    pub radius: f64,
}

impl TouchLayout {
    /// Shared admission/affordance geometry, reserving the top 30% and 96-point footer.
    pub fn new(viewport: [f64; 2]) -> Option<Self> {
        if !valid_viewport(viewport) {
            return None;
        }
        let start_y = viewport[1] * 0.3;
        let end_y = viewport[1] - 96.0;
        let span = end_y - start_y;
        if span < 32.0 {
            return None;
        }
        let radius = 80.0_f64.min(viewport[0] * 0.18).min(span / 2.0);
        if radius <= 0.0 {
            return None;
        }
        let center_y = (viewport[1] * 0.72).clamp(start_y + radius, end_y - radius);
        Some(Self { start_y, end_y, center_y, radius })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ContactAffordance {
    pub id: u64,
    pub origin: [f64; 2],
    pub position: [f64; 2],
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TouchAffordances {
    pub movement: Option<ContactAffordance>,
    pub look: Option<ContactAffordance>,
    pub movement_radius: f64,
    pub deadzone: f64,
}

pub struct TouchReducer {
    viewport: Option<[f64; 2]>,
    radius: f64,
    deadzone: f64,
    movement: Option<ContactAffordance>,
    look: Option<ContactAffordance>,
    look_delta: [f64; 2],
}

impl TouchReducer {
    /// Deadzone is a radius fraction in [0, 1); radius must be positive.
    pub fn new(viewport: [f64; 2], radius: f64, deadzone: f64) -> Option<Self> {
        if !valid_viewport(viewport)
            || !radius.is_finite()
            || radius <= 0.0
            || !deadzone.is_finite()
            || !(0.0..1.0).contains(&deadzone)
        {
            return None;
        }
        Some(Self {
            viewport: Some(viewport),
            radius,
            deadzone,
            movement: None,
            look: None,
            look_delta: [0.0; 2],
        })
    }

    /// None denies admission (for example, UI ownership). No role is inferred
    /// from position. Rejected IDs cannot enter via move; a new start is needed.
    /// True means this reducer captured the contact, including duplicate starts.
    pub fn start(&mut self, id: u64, position: [f64; 2], zone: Option<TouchZone>) -> bool {
        if self.owns(id) {
            return true;
        }
        let Some(viewport) = self.viewport else {
            return false;
        };
        if !finite_point(position)
            || position[0] < 0.0
            || position[1] < 0.0
            || position[0] > viewport[0]
            || position[1] > viewport[1]
        {
            return false;
        }
        let slot = match zone {
            Some(TouchZone::Movement) => &mut self.movement,
            Some(TouchZone::Look) => &mut self.look,
            None => return false,
        };
        if slot.is_some() {
            return false;
        }
        *slot = Some(ContactAffordance { id, origin: position, position });
        true
    }

    /// Captured contacts may leave the viewport; their role never changes.
    /// Invalid samples cancel that contact rather than poisoning frame intents.
    pub fn move_contact(&mut self, id: u64, position: [f64; 2]) -> bool {
        if !self.owns(id) {
            return false;
        }
        if !finite_point(position) {
            self.cancel(id);
            return true;
        }
        if let Some(contact) = self.movement.as_mut().filter(|c| c.id == id) {
            let dx = position[0] - contact.origin[0];
            let dy = position[1] - contact.origin[1];
            if !dx.hypot(dy).is_finite() {
                self.cancel(id);
            } else {
                contact.position = position;
            }
        } else if let Some(contact) = self.look.as_mut().filter(|c| c.id == id) {
            let next = [
                self.look_delta[0] + (position[0] - contact.position[0]),
                self.look_delta[1] + (position[1] - contact.position[1]),
            ];
            if !finite_point(next) {
                self.cancel(id);
            } else {
                self.look_delta = next;
                contact.position = position;
            }
        }
        true
    }

    /// Release preserves already accumulated look for the next frame drain.
    pub fn end(&mut self, id: u64) -> bool {
        if self.movement.is_some_and(|c| c.id == id) {
            self.movement = None;
            true
        } else if self.look.is_some_and(|c| c.id == id) {
            self.look = None;
            true
        } else {
            false
        }
    }

    /// Cancellation of a live look contact also discards its pending delta.
    pub fn cancel(&mut self, id: u64) -> bool {
        if self.look.is_some_and(|c| c.id == id) {
            self.look_delta = [0.0; 2];
        }
        self.end(id)
    }

    pub fn reset(&mut self) {
        self.movement = None;
        self.look = None;
        self.look_delta = [0.0; 2];
    }

    /// Every resize resets gestures. Invalid/zero sizes disable admission until
    /// a valid resize, so minimized surfaces cannot retain stale geometry.
    pub fn resize(&mut self, viewport: [f64; 2]) -> bool {
        self.reset();
        self.viewport = valid_viewport(viewport).then_some(viewport);
        self.viewport.is_some()
    }

    /// [right, forward], radial deadzone remapped continuously to unit magnitude.
    pub fn movement_axes(&self) -> [f64; 2] {
        let Some(contact) = self.movement else {
            return [0.0; 2];
        };
        let dx = contact.position[0] - contact.origin[0];
        let dy = contact.origin[1] - contact.position[1];
        let length = dx.hypot(dy);
        if length == 0.0 {
            return [0.0; 2];
        }
        let deflection = (length / self.radius).min(1.0);
        let magnitude = ((deflection - self.deadzone) / (1.0 - self.deadzone)).max(0.0);
        [dx / length * magnitude, dy / length * magnitude]
    }

    /// Raw [dx, dy] in logical points, Y down; sensitivity belongs to the host.
    pub fn drain_look_delta(&mut self) -> [f64; 2] {
        std::mem::replace(&mut self.look_delta, [0.0; 2])
    }

    pub fn affordances(&self) -> TouchAffordances {
        TouchAffordances {
            movement: self.movement,
            look: self.look,
            movement_radius: self.radius,
            deadzone: self.deadzone,
        }
    }

    pub fn owns(&self, id: u64) -> bool {
        self.movement.is_some_and(|c| c.id == id) || self.look.is_some_and(|c| c.id == id)
    }
}

fn finite_point(point: [f64; 2]) -> bool {
    point.iter().all(|v| v.is_finite())
}

fn valid_viewport(viewport: [f64; 2]) -> bool {
    finite_point(viewport) && viewport.iter().all(|v| *v > 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_portrait_and_landscape_keep_full_radius_inside_admission() {
        for viewport in [[400.0, 800.0], [800.0, 320.0], [800.0, 600.0]] {
            let layout = TouchLayout::new(viewport).unwrap();
            assert_eq!(layout.start_y, viewport[1] * 0.3);
            assert_eq!(layout.end_y, viewport[1] - 96.0);
            assert!(layout.center_y - layout.radius >= layout.start_y);
            assert!(layout.center_y + layout.radius <= layout.end_y);
            assert!(layout.radius <= 80.0 && layout.radius <= viewport[0] * 0.18);
        }
        let portrait = TouchLayout::new([400.0, 800.0]).unwrap();
        assert_eq!(portrait.radius, 72.0);
        assert_eq!(portrait.center_y, 576.0);
        let landscape = TouchLayout::new([800.0, 320.0]).unwrap();
        assert_eq!(landscape.radius, 64.0);
        assert_eq!(landscape.center_y, 160.0);
        assert_eq!(TouchLayout::new([800.0, 600.0]).unwrap().radius, 80.0);
    }

    #[test]
    fn layout_rejects_invalid_sizes_and_insufficient_usable_span() {
        for viewport in [
            [0.0, 800.0], [-1.0, 800.0], [800.0, 0.0],
            [800.0, 180.0], [800.0, 96.0], [800.0, -1.0],
            [f64::NAN, 800.0], [800.0, f64::INFINITY],
            [f64::INFINITY, 800.0], [800.0, f64::NAN],
        ] {
            assert!(TouchLayout::new(viewport).is_none(), "{viewport:?}");
        }
        assert!(TouchLayout::new([800.0, 183.0]).is_some());
    }

    fn reducer() -> TouchReducer {
        TouchReducer::new([800.0, 600.0], 100.0, 0.2).unwrap()
    }

    fn close(actual: [f64; 2], expected: [f64; 2]) {
        for i in 0..2 {
            assert!((actual[i] - expected[i]).abs() < 1e-12, "{actual:?} != {expected:?}");
        }
    }

    #[test]
    fn simultaneous_roles_third_contact_and_independent_release() {
        let mut r = reducer();
        assert!(r.start(1, [100.0, 300.0], Some(TouchZone::Movement)));
        assert!(r.start(2, [600.0, 300.0], Some(TouchZone::Look)));
        assert!(!r.start(3, [500.0, 300.0], Some(TouchZone::Look)));
        r.move_contact(1, [160.0, 300.0]);
        r.move_contact(2, [610.0, 295.0]);
        close(r.movement_axes(), [0.5, 0.0]);
        close(r.drain_look_delta(), [10.0, -5.0]);
        assert!(r.end(1));
        close(r.movement_axes(), [0.0; 2]);
        assert!(r.owns(2));
        assert!(!r.move_contact(3, [650.0, 300.0]));
        assert!(r.end(2));
        assert!(!r.end(2));
    }

    #[test]
    fn deadzone_remap_forward_sign_and_radial_bound() {
        let mut r = reducer();
        r.start(1, [100.0, 300.0], Some(TouchZone::Movement));
        for x in [100.0, 110.0, 120.0] {
            r.move_contact(1, [x, 300.0]);
            close(r.movement_axes(), [0.0; 2]);
        }
        r.move_contact(1, [100.0, 240.0]);
        close(r.movement_axes(), [0.0, 0.5]);
        r.move_contact(1, [1100.0, -700.0]);
        close(r.movement_axes(), [0.5_f64.sqrt(); 2]);
    }

    #[test]
    fn role_crossing_and_duplicate_start_do_not_recapture() {
        let mut r = reducer();
        r.start(1, [100.0, 300.0], Some(TouchZone::Movement));
        r.start(2, [600.0, 300.0], Some(TouchZone::Look));
        r.move_contact(1, [700.0, 300.0]);
        r.move_contact(2, [50.0, 300.0]);
        assert!(r.start(1, [700.0, 300.0], None));
        assert!(r.start(2, [50.0, 300.0], Some(TouchZone::Movement)));
        close(r.movement_axes(), [1.0, 0.0]);
        close(r.drain_look_delta(), [-550.0, 0.0]);
        assert_eq!(r.affordances().movement.unwrap().origin, [100.0, 300.0]);
    }

    #[test]
    fn ui_denied_and_unknown_contacts_cannot_enter_on_move() {
        let mut r = reducer();
        assert!(!r.start(9, [100.0, 100.0], None));
        assert!(!r.move_contact(9, [200.0, 200.0]));
        assert!(!r.cancel(9));
        close(r.movement_axes(), [0.0; 2]);
        close(r.drain_look_delta(), [0.0; 2]);
    }

    #[test]
    fn look_accumulates_drains_once_and_end_preserves_final_motion() {
        let mut r = reducer();
        r.start(2, [500.0, 300.0], Some(TouchZone::Look));
        close(r.drain_look_delta(), [0.0; 2]);
        r.move_contact(2, [510.0, 305.0]);
        r.move_contact(2, [507.0, 312.0]);
        close(r.drain_look_delta(), [7.0, 12.0]);
        close(r.drain_look_delta(), [0.0; 2]);
        r.move_contact(2, [509.0, 311.0]);
        r.end(2);
        close(r.drain_look_delta(), [2.0, -1.0]);
    }

    #[test]
    fn cancel_reset_and_resize_clear_intents() {
        let mut r = reducer();
        r.start(1, [100.0, 300.0], Some(TouchZone::Movement));
        r.start(2, [500.0, 300.0], Some(TouchZone::Look));
        r.move_contact(1, [200.0, 300.0]);
        r.move_contact(2, [510.0, 300.0]);
        assert!(r.cancel(2));
        close(r.drain_look_delta(), [0.0; 2]);
        close(r.movement_axes(), [1.0, 0.0]);
        r.reset();
        assert!(!r.owns(1));
        close(r.movement_axes(), [0.0; 2]);
        r.start(2, [500.0, 300.0], Some(TouchZone::Look));
        r.move_contact(2, [520.0, 300.0]);
        assert!(!r.resize([0.0, 600.0]));
        close(r.drain_look_delta(), [0.0; 2]);
        assert!(!r.start(1, [0.0; 2], Some(TouchZone::Movement)));
        assert!(r.resize([600.0, 800.0]));
        assert!(r.start(1, [50.0; 2], Some(TouchZone::Movement)));
        assert!(r.resize([600.0, 800.0]));
        assert!(!r.owns(1));
    }

    #[test]
    fn invalid_configuration_and_samples_never_emit_nonfinite_intents() {
        for radius in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(TouchReducer::new([800.0, 600.0], radius, 0.2).is_none());
        }
        for deadzone in [-0.1, 1.0, f64::NAN, f64::INFINITY] {
            assert!(TouchReducer::new([800.0, 600.0], 100.0, deadzone).is_none());
        }
        assert!(TouchReducer::new([f64::NAN, 600.0], 100.0, 0.2).is_none());
        let mut r = reducer();
        for point in [[f64::NAN, 0.0], [0.0, f64::INFINITY], [-1.0, 0.0], [801.0, 0.0]] {
            assert!(!r.start(1, point, Some(TouchZone::Movement)));
        }
        for zone in [TouchZone::Movement, TouchZone::Look] {
            r.start(1, [100.0; 2], Some(zone));
            assert!(r.move_contact(1, [f64::NAN, 100.0]));
            assert!(!r.owns(1));
            close(r.movement_axes(), [0.0; 2]);
            close(r.drain_look_delta(), [0.0; 2]);
        }
        r.start(1, [100.0; 2], Some(TouchZone::Movement));
        r.move_contact(1, [f64::MAX; 2]);
        assert!(!r.owns(1));
        r.start(1, [100.0; 2], Some(TouchZone::Look));
        r.move_contact(1, [f64::MAX, 100.0]);
        r.move_contact(1, [-f64::MAX, 100.0]);
        assert!(!r.owns(1));
        close(r.drain_look_delta(), [0.0; 2]);
    }

    #[test]
    fn zero_deadzone_and_affordance_snapshot() {
        let mut r = TouchReducer::new([800.0, 600.0], 80.0, 0.0).unwrap();
        r.start(0, [100.0; 2], Some(TouchZone::Movement));
        r.move_contact(0, [120.0, 100.0]);
        close(r.movement_axes(), [0.25, 0.0]);
        let state = r.affordances();
        assert_eq!(state.movement_radius, 80.0);
        assert_eq!(state.deadzone, 0.0);
        assert_eq!(state.movement.unwrap().position, [120.0, 100.0]);
        assert_eq!(state.look, None);
        r.reset();
        assert!(state.movement.is_some());
        assert!(r.affordances().movement.is_none());
    }
}
