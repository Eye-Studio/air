use std::collections::{HashMap, HashSet};

use crate::touch::{TouchAffordances, TouchLayout, TouchReducer, TouchZone};
use winit::event::{
    DeviceId, ElementState, MouseButton, MouseScrollDelta, Touch, TouchPhase, WindowEvent,
};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::CursorGrabMode;

#[derive(Default)]
pub struct InputState {
    pub keys: HashSet<KeyCode>,
    pub mouse_delta: (f32, f32),
    pub scroll_y: f32,
    pub pointer_locked: bool,
    pub left_mouse: bool,
    pub mouse_look: bool,
    want_pointer_lock: bool,
    want_release_pointer: bool,
    tab_pressed: bool,
    m_pressed: bool,
    escape_pressed: bool,
    bracket_left: bool,
    bracket_right: bool,
    last_cursor: Option<(f64, f64)>,
    camera_toggle: bool,
    jump_pressed: bool,
    engine_toggle: bool,
    touch: Option<TouchReducer>,
    // None is UI-owned; Some stays gameplay-owned even after reset or rejection.
    touch_sequences: HashMap<(DeviceId, u64), Option<u64>>,
    next_touch_id: u64,
    touch_seen: bool,
    touch_viewport: Option<[f64; 2]>,
    touch_scale: Option<f64>,
    filtered_touch_axes: [f64; 2],
    touch_vertical: f64,
}

impl InputState {
    /// Viewport is in logical points; scale converts winit physical locations.
    /// Zone is consulted only at Started. True includes ignored third contacts
    /// and old gameplay sequences retained across reset/resize until release.
    pub fn route_touch(
        &mut self,
        event: &Touch,
        viewport: [f64; 2],
        scale: f64,
        zone: Option<TouchZone>,
    ) -> bool {
        self.touch_seen = true;
        if self.touch_viewport != Some(viewport) {
            self.resize_touch(viewport);
        }
        if self.touch_scale != Some(scale) {
            self.reset_touch();
            self.touch_scale = Some(scale);
        }
        let key = (event.device_id, event.id);
        if event.phase == TouchPhase::Started && !self.touch_sequences.contains_key(&key) {
            let owner = zone.map(|_| {
                // Avoid aliasing a still-live ID even across counter wraparound.
                while self
                    .touch_sequences
                    .values()
                    .any(|id| *id == Some(self.next_touch_id))
                {
                    self.next_touch_id = self.next_touch_id.wrapping_add(1);
                }
                let id = self.next_touch_id;
                self.next_touch_id = self.next_touch_id.wrapping_add(1);
                id
            });
            self.touch_sequences.insert(key, owner);
            if let (Some(id), Some(reducer)) = (owner, self.touch.as_mut()) {
                if scale.is_finite() && scale > 0.0 {
                    reducer.start(
                        id,
                        [event.location.x / scale, event.location.y / scale],
                        zone,
                    );
                }
            }
        }
        let owner = self.touch_sequences.get(&key).copied().flatten();
        if let (Some(id), Some(reducer)) = (owner, self.touch.as_mut()) {
            match event.phase {
                TouchPhase::Moved => {
                    if scale.is_finite() && scale > 0.0 {
                        reducer
                            .move_contact(id, [event.location.x / scale, event.location.y / scale]);
                    } else {
                        reducer.cancel(id);
                    }
                }
                TouchPhase::Ended => {
                    reducer.end(id);
                }
                TouchPhase::Cancelled => {
                    reducer.cancel(id);
                }
                TouchPhase::Started => {}
            }
        }
        if matches!(event.phase, TouchPhase::Ended | TouchPhase::Cancelled) {
            self.touch_sequences.remove(&key);
        }
        owner.is_some()
    }

    /// Stop intents without transferring old gameplay sequences to the UI.
    pub fn reset_touch(&mut self) {
        if let Some(reducer) = self.touch.as_mut() {
            reducer.reset();
        }
        self.filtered_touch_axes = [0.0; 2];
        self.touch_vertical = 0.0;
    }

    pub fn set_touch_vertical(&mut self, axis: f64) {
        self.touch_vertical = if axis.is_finite() {
            axis.clamp(-1.0, 1.0)
        } else {
            0.0
        };
    }

    pub fn vertical_axis(&self) -> f64 {
        (f64::from(key_space(self) as u8) + self.touch_vertical).clamp(-1.0, 1.0)
    }

    pub fn request_jump(&mut self) {
        self.jump_pressed = true;
    }

    pub fn resize_touch(&mut self, viewport: [f64; 2]) {
        self.reset_touch();
        self.touch_viewport = Some(viewport);
        self.touch = TouchLayout::new(viewport)
            .and_then(|layout| TouchReducer::new(viewport, layout.radius, 0.2));
    }

    pub fn take_touch_look_delta(&mut self) -> [f64; 2] {
        self.touch
            .as_mut()
            .map_or([0.0; 2], TouchReducer::drain_look_delta)
    }

    pub fn touch_affordances(&self) -> Option<TouchAffordances> {
        self.touch.as_ref().map(TouchReducer::affordances)
    }

    pub fn touch_mode(&self) -> bool {
        cfg!(any(target_os = "android", target_os = "ios")) || self.touch_seen
    }

    pub fn take_engine_toggle(&mut self) -> bool {
        std::mem::take(&mut self.engine_toggle)
    }
    pub fn filtered_keys(&self, omit: &[KeyCode]) -> Self {
        let mut input = Self::default();
        input.keys = self
            .keys
            .iter()
            .copied()
            .filter(|key| !omit.contains(key))
            .collect();
        input.touch_seen = self.touch_seen;
        if !omit.contains(&KeyCode::Space) {
            input.touch_vertical = self.touch_vertical;
        }
        input.filtered_touch_axes = self.touch_axes();
        for (axis, positive, negative) in [
            (0, KeyCode::KeyD, KeyCode::KeyA),
            (1, KeyCode::KeyW, KeyCode::KeyS),
        ] {
            if (input.filtered_touch_axes[axis] > 0.0 && omit.contains(&positive))
                || (input.filtered_touch_axes[axis] < 0.0 && omit.contains(&negative))
            {
                input.filtered_touch_axes[axis] = 0.0;
            }
        }
        input
    }
    pub fn take_camera_toggle(&mut self) -> bool {
        std::mem::take(&mut self.camera_toggle)
    }
    pub fn take_jump(&mut self) -> bool {
        std::mem::take(&mut self.jump_pressed)
    }
    pub fn movement_axes(&self) -> [f64; 2] {
        let touch = self.touch_axes();
        [
            (f64::from(key_d(self) as u8) - f64::from(key_a(self) as u8) + touch[0])
                .clamp(-1.0, 1.0),
            (f64::from(key_w(self) as u8) - f64::from(key_s(self) as u8) + touch[1])
                .clamp(-1.0, 1.0),
        ]
    }
    fn touch_axes(&self) -> [f64; 2] {
        self.touch
            .as_ref()
            .map_or(self.filtered_touch_axes, TouchReducer::movement_axes)
    }
    pub fn end_frame(&mut self) {
        self.engine_toggle = false;
        self.mouse_delta = (0.0, 0.0);
        self.scroll_y = 0.0;
    }

    pub fn is_down(&self, code: KeyCode) -> bool {
        self.keys.contains(&code)
    }

    pub fn is_captured(&self) -> bool {
        self.pointer_locked || (self.mouse_look && self.left_mouse)
    }

    pub fn take_escape(&mut self) -> bool {
        std::mem::take(&mut self.escape_pressed)
    }

    pub fn take_tab(&mut self) -> bool {
        std::mem::take(&mut self.tab_pressed)
    }

    pub fn take_m(&mut self) -> bool {
        std::mem::take(&mut self.m_pressed)
    }

    pub fn take_bracket_left(&mut self) -> bool {
        std::mem::take(&mut self.bracket_left)
    }

    pub fn take_bracket_right(&mut self) -> bool {
        std::mem::take(&mut self.bracket_right)
    }

    pub fn peek_mouse_delta(&self) -> (f32, f32) {
        self.mouse_delta
    }

    pub fn take_mouse_look_delta(&mut self) -> (f32, f32) {
        let delta = self.mouse_delta;
        self.mouse_delta = (0.0, 0.0);
        delta
    }

    pub fn handle_window_event(&mut self, event: &WindowEvent, allow_mouse_capture: bool) {
        match event {
            WindowEvent::KeyboardInput { event, .. } => {
                if event.repeat {
                    return;
                }
                if let PhysicalKey::Code(code) = event.physical_key {
                    match event.state {
                        ElementState::Pressed => {
                            self.keys.insert(code);
                            match code {
                                KeyCode::KeyC => self.camera_toggle = true,
                                KeyCode::KeyE => self.engine_toggle = true,
                                KeyCode::Space => self.jump_pressed = true,
                                KeyCode::Tab => self.tab_pressed = true,
                                KeyCode::KeyM => self.m_pressed = true,
                                KeyCode::Escape => self.escape_pressed = true,
                                KeyCode::BracketLeft => self.bracket_left = true,
                                KeyCode::BracketRight => self.bracket_right = true,
                                _ => {}
                            }
                        }
                        ElementState::Released => {
                            self.keys.remove(&code);
                        }
                    }
                }
            }
            WindowEvent::MouseInput { state, button, .. } => {
                if *button != MouseButton::Left {
                    return;
                }
                let pressed = *state == ElementState::Pressed;
                if !allow_mouse_capture {
                    if !pressed {
                        self.left_mouse = false;
                        if !self.pointer_locked {
                            self.mouse_look = false;
                        }
                    }
                    return;
                }
                if pressed {
                    self.left_mouse = true;
                    self.want_pointer_lock = true;
                    self.last_cursor = None;
                } else {
                    self.left_mouse = false;
                    if !self.pointer_locked {
                        self.mouse_look = false;
                        self.last_cursor = None;
                    }
                }
            }
            WindowEvent::CursorMoved { position, .. } => {
                if self.mouse_look && !self.pointer_locked {
                    if let Some((lx, ly)) = self.last_cursor {
                        self.mouse_delta.0 += (position.x - lx) as f32;
                        self.mouse_delta.1 += (position.y - ly) as f32;
                    }
                    self.last_cursor = Some((position.x, position.y));
                }
            }
            WindowEvent::MouseWheel { delta, .. } => {
                self.scroll_y += match delta {
                    MouseScrollDelta::LineDelta(_, y) => *y,
                    MouseScrollDelta::PixelDelta(p) => p.y as f32 * 0.01,
                };
            }
            WindowEvent::Focused(false) => {
                self.reset_touch();
                self.touch_sequences.clear();
                self.keys.clear();
                self.camera_toggle = false;
                self.jump_pressed = false;
                self.release_pointer_lock();
            }
            _ => {}
        }
    }

    pub fn handle_device_event(&mut self, event: &winit::event::DeviceEvent) {
        if let winit::event::DeviceEvent::MouseMotion { delta } = event {
            if self.pointer_locked {
                self.mouse_delta.0 += delta.0 as f32;
                self.mouse_delta.1 += delta.1 as f32;
            }
        }
    }

    pub fn apply_pointer(&mut self, window: &winit::window::Window) {
        if self.want_release_pointer {
            let _ = window.set_cursor_grab(CursorGrabMode::None);
            window.set_cursor_visible(true);
            self.pointer_locked = false;
            self.mouse_look = false;
            self.left_mouse = false;
            self.want_pointer_lock = false;
            self.want_release_pointer = false;
            self.last_cursor = None;
            return;
        }

        if self.want_pointer_lock && !self.pointer_locked {
            self.want_pointer_lock = false;
            let grabbed = window
                .set_cursor_grab(CursorGrabMode::Locked)
                .or_else(|_| window.set_cursor_grab(CursorGrabMode::Confined));
            if grabbed.is_ok() {
                window.set_cursor_visible(false);
                self.pointer_locked = true;
                self.mouse_look = true;
            } else {
                self.mouse_look = self.left_mouse;
            }
        }

        if !self.pointer_locked {
            self.mouse_look = self.left_mouse;
        }
    }

    pub fn release_pointer_lock(&mut self) {
        self.want_release_pointer = true;
        self.want_pointer_lock = false;
    }

    pub fn release_mouse_look(&mut self) {
        self.release_pointer_lock();
    }
}

pub fn key_w(input: &InputState) -> bool {
    input.is_down(KeyCode::KeyW)
}

pub fn key_s(input: &InputState) -> bool {
    input.is_down(KeyCode::KeyS)
}

pub fn key_a(input: &InputState) -> bool {
    input.is_down(KeyCode::KeyA)
}

pub fn key_d(input: &InputState) -> bool {
    input.is_down(KeyCode::KeyD)
}

pub fn key_space(input: &InputState) -> bool {
    input.is_down(KeyCode::Space)
}

pub fn key_shift(input: &InputState) -> bool {
    input.is_down(KeyCode::ShiftLeft) || input.is_down(KeyCode::ShiftRight)
}

pub fn key_arrow_left(input: &InputState) -> bool {
    input.is_down(KeyCode::ArrowLeft)
}

pub fn key_arrow_right(input: &InputState) -> bool {
    input.is_down(KeyCode::ArrowRight)
}

pub fn key_arrow_up(input: &InputState) -> bool {
    input.is_down(KeyCode::ArrowUp)
}

pub fn key_arrow_down(input: &InputState) -> bool {
    input.is_down(KeyCode::ArrowDown)
}

#[cfg(test)]
mod touch_tests {
    use super::*;

    #[test]
    fn focus_loss_releases_sequence_ids_for_a_new_physical_contact() {
        let mut input = InputState::default();
        assert!(!route(&mut input, 1, TouchPhase::Started, [100.0; 2], None));
        input.handle_window_event(&WindowEvent::Focused(false), false);
        assert!(route(&mut input, 1, TouchPhase::Started, [100.0; 2], Some(TouchZone::Movement)));
        route(&mut input, 1, TouchPhase::Moved, [180.0, 100.0], None);
        close(input.movement_axes(), [1.0, 0.0]);
    }

    #[test]
    fn resize_recreates_reducer_with_shared_layout_radius() {
        let mut input = InputState::default();
        for (viewport, radius) in [
            ([800.0, 600.0], 80.0),
            ([800.0, 320.0], 64.0),
            ([400.0, 800.0], 72.0),
        ] {
            input.resize_touch(viewport);
            assert_eq!(input.touch_affordances().unwrap().movement_radius, radius);
            assert_eq!(input.touch_affordances().unwrap().deadzone, 0.2);
        }
        input.resize_touch([800.0, 180.0]);
        assert!(input.touch_affordances().is_none());
        input.resize_touch([800.0, 600.0]);
        assert_eq!(input.touch_affordances().unwrap().movement_radius, 80.0);
    }

    fn event(id: u64, phase: TouchPhase, point: [f64; 2]) -> Touch {
        Touch {
            device_id: DeviceId::dummy(),
            phase,
            location: winit::dpi::PhysicalPosition::new(point[0], point[1]),
            force: None,
            id,
        }
    }

    fn route(
        input: &mut InputState,
        id: u64,
        phase: TouchPhase,
        point: [f64; 2],
        zone: Option<TouchZone>,
    ) -> bool {
        input.route_touch(&event(id, phase, point), [800.0, 600.0], 1.0, zone)
    }

    fn close(actual: [f64; 2], expected: [f64; 2]) {
        for i in 0..2 {
            assert!(
                (actual[i] - expected[i]).abs() < 1e-12,
                "{actual:?} != {expected:?}"
            );
        }
    }

    #[test]
    fn touch_and_keyboard_release_are_independent_without_pointer_capture() {
        let mut input = InputState::default();
        input.keys.insert(KeyCode::KeyW);
        assert!(route(
            &mut input,
            7,
            TouchPhase::Started,
            [100.0; 2],
            Some(TouchZone::Movement)
        ));
        route(&mut input, 7, TouchPhase::Moved, [148.0, 100.0], None);
        close(input.movement_axes(), [0.5, 1.0]);
        input.keys.remove(&KeyCode::KeyW);
        close(input.movement_axes(), [0.5, 0.0]);
        input.keys.insert(KeyCode::KeyW);
        assert!(route(
            &mut input,
            7,
            TouchPhase::Ended,
            [148.0, 100.0],
            None
        ));
        close(input.movement_axes(), [0.0, 1.0]);
        assert!(!input.pointer_locked && !input.mouse_look && !input.want_pointer_lock);
    }

    #[test]
    fn ui_sequences_are_never_promoted_and_third_contacts_stay_consumed() {
        let mut input = InputState::default();
        assert!(!route(&mut input, 9, TouchPhase::Started, [100.0; 2], None));
        assert!(!route(
            &mut input,
            9,
            TouchPhase::Moved,
            [200.0; 2],
            Some(TouchZone::Movement)
        ));
        assert!(!route(
            &mut input,
            9,
            TouchPhase::Started,
            [200.0; 2],
            Some(TouchZone::Movement)
        ));
        assert!(route(
            &mut input,
            1,
            TouchPhase::Started,
            [100.0; 2],
            Some(TouchZone::Movement)
        ));
        assert!(route(
            &mut input,
            2,
            TouchPhase::Started,
            [500.0; 2],
            Some(TouchZone::Look)
        ));
        assert!(route(
            &mut input,
            3,
            TouchPhase::Started,
            [200.0; 2],
            Some(TouchZone::Movement)
        ));
        route(&mut input, 1, TouchPhase::Ended, [100.0; 2], None);
        assert!(route(
            &mut input,
            3,
            TouchPhase::Moved,
            [280.0, 200.0],
            Some(TouchZone::Movement)
        ));
        close(input.movement_axes(), [0.0; 2]);
        assert!(route(
            &mut input,
            3,
            TouchPhase::Cancelled,
            [280.0, 200.0],
            None
        ));
        assert!(!route(&mut input, 9, TouchPhase::Ended, [200.0; 2], None));
        assert!(!route(
            &mut input,
            99,
            TouchPhase::Moved,
            [200.0; 2],
            Some(TouchZone::Look)
        ));
    }

    #[test]
    fn reset_and_resize_keep_old_gameplay_ownership_until_release() {
        let mut input = InputState::default();
        route(
            &mut input,
            1,
            TouchPhase::Started,
            [100.0; 2],
            Some(TouchZone::Movement),
        );
        route(&mut input, 1, TouchPhase::Moved, [180.0, 100.0], None);
        input.keys.insert(KeyCode::KeyD);
        input.reset_touch();
        assert!(route(
            &mut input,
            1,
            TouchPhase::Moved,
            [250.0, 100.0],
            Some(TouchZone::Movement)
        ));
        assert!(route(
            &mut input,
            1,
            TouchPhase::Started,
            [250.0, 100.0],
            Some(TouchZone::Movement)
        ));
        close(input.movement_axes(), [1.0, 0.0]);
        assert!(input.touch_affordances().unwrap().movement.is_none());
        input.resize_touch([400.0, 300.0]);
        assert!(input.route_touch(
            &event(1, TouchPhase::Ended, [250.0, 100.0]),
            [400.0, 300.0],
            1.0,
            None
        ));
        assert!(!input.route_touch(
            &event(1, TouchPhase::Moved, [250.0, 100.0]),
            [400.0, 300.0],
            1.0,
            Some(TouchZone::Movement)
        ));
        assert!(input.is_down(KeyCode::KeyD));
    }

    #[test]
    fn filtering_suppresses_matching_touch_directions_and_vertical() {
        let mut input = InputState::default();
        route(
            &mut input,
            1,
            TouchPhase::Started,
            [100.0; 2],
            Some(TouchZone::Movement),
        );
        route(&mut input, 1, TouchPhase::Moved, [148.0, 52.0], None);
        input.keys.insert(KeyCode::KeyA);
        input.set_touch_vertical(-0.5);
        let original = input.touch_axes();
        let filtered = input.filtered_keys(&[KeyCode::KeyW, KeyCode::KeyA, KeyCode::Space]);
        close(filtered.movement_axes(), [original[0], 0.0]);
        assert_eq!(filtered.vertical_axis(), 0.0);
        close(
            input.filtered_keys(&[KeyCode::KeyS]).movement_axes(),
            input.movement_axes(),
        );
        let again = filtered.filtered_keys(&[KeyCode::KeyD]);
        close(again.movement_axes(), [0.0; 2]);
        close(input.touch_axes(), original);
        route(&mut input, 1, TouchPhase::Moved, [52.0, 148.0], None);
        close(
            input
                .filtered_keys(&[KeyCode::KeyS, KeyCode::KeyA])
                .movement_axes(),
            [0.0; 2],
        );
    }

    #[test]
    fn logical_scaling_look_drain_and_invalid_scale() {
        let mut input = InputState::default();
        assert!(input.route_touch(
            &event(1, TouchPhase::Started, [1000.0, 400.0]),
            [800.0, 600.0],
            2.0,
            Some(TouchZone::Look)
        ));
        input.route_touch(
            &event(1, TouchPhase::Moved, [1020.0, 390.0]),
            [800.0, 600.0],
            2.0,
            None,
        );
        close(input.take_touch_look_delta(), [10.0, -5.0]);
        close(input.take_touch_look_delta(), [0.0; 2]);
        input.route_touch(
            &event(1, TouchPhase::Moved, [1040.0, 400.0]),
            [800.0, 600.0],
            2.0,
            None,
        );
        assert!(input.route_touch(
            &event(1, TouchPhase::Moved, [1050.0, 400.0]),
            [800.0, 600.0],
            0.0,
            None
        ));
        close(input.take_touch_look_delta(), [0.0; 2]);
        assert!(input.touch_mode());
    }

    #[test]
    fn reducer_ids_differ_from_host_ids_and_do_not_alias_on_wraparound() {
        let mut input = InputState::default();
        input.next_touch_id = u64::MAX;
        route(
            &mut input,
            0,
            TouchPhase::Started,
            [100.0; 2],
            Some(TouchZone::Movement),
        );
        route(
            &mut input,
            u64::MAX,
            TouchPhase::Started,
            [500.0; 2],
            Some(TouchZone::Look),
        );
        let state = input.touch_affordances().unwrap();
        assert_eq!(state.movement.unwrap().id, u64::MAX);
        assert_eq!(state.look.unwrap().id, 0);
        input.next_touch_id = u64::MAX;
        route(
            &mut input,
            7,
            TouchPhase::Started,
            [200.0; 2],
            Some(TouchZone::Movement),
        );
        assert_eq!(input.touch_sequences[&(DeviceId::dummy(), 7)], Some(1));
        assert_eq!(input.touch_sequences.len(), 3);
    }

    #[test]
    fn vertical_jump_and_focus_reset_are_independent_of_held_keys() {
        let mut input = InputState::default();
        for (value, expected) in [(2.0, 1.0), (-2.0, -1.0), (f64::NAN, 0.0)] {
            input.set_touch_vertical(value);
            assert_eq!(input.vertical_axis(), expected);
        }
        input.set_touch_vertical(-0.5);
        input.keys.insert(KeyCode::Space);
        assert_eq!(input.vertical_axis(), 0.5);
        input.request_jump();
        assert!(input.take_jump());
        assert!(!input.take_jump());
        input.reset_touch();
        assert!(input.is_down(KeyCode::Space));
        assert_eq!(input.vertical_axis(), 1.0);
        route(
            &mut input,
            1,
            TouchPhase::Started,
            [100.0; 2],
            Some(TouchZone::Movement),
        );
        input.set_touch_vertical(1.0);
        input.request_jump();
        input.handle_window_event(&WindowEvent::Focused(false), false);
        assert_eq!(input.vertical_axis(), 0.0);
        assert!(!input.take_jump());
        assert!(input.keys.is_empty());
        assert!(!route(&mut input, 1, TouchPhase::Ended, [100.0; 2], None));
    }
}
