use std::collections::HashSet;

use winit::event::{ElementState, MouseButton, MouseScrollDelta, WindowEvent};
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
}

impl InputState {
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
        input
    }
    pub fn take_camera_toggle(&mut self) -> bool {
        std::mem::take(&mut self.camera_toggle)
    }
    pub fn take_jump(&mut self) -> bool {
        std::mem::take(&mut self.jump_pressed)
    }
    pub fn movement_axes(&self) -> [f64; 2] {
        [
            f64::from(key_d(self) as u8) - f64::from(key_a(self) as u8),
            f64::from(key_w(self) as u8) - f64::from(key_s(self) as u8),
        ]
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
