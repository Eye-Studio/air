import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../native/src/lib.rs', import.meta.url), 'utf8');
const part = (from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `missing host boundary ${from}`);
  return source.slice(start, end);
};

test('native frame admission precedes all render work including unsolicited redraws', () => {
  const render = part('    fn render_frame(', '    fn handle_escape(');
  assert.ok(render.indexOf('self.frame_pacing.allow_redraw(') < render.indexOf('self.apply_mouse_from_input();'));
  assert.match(render,/if !self\.frame_pacing\.allow_redraw\([\s\S]*?\) \{\s*return;/);
  assert.ok(render.indexOf('self.frame_pacing.allow_redraw(') < render.indexOf('gpu.render('));
  assert.ok(render.indexOf('self.frame_pacing.allow_redraw(') < render.indexOf('gpu.resize('));
  assert.match(render,/if self\.pending_resize \{[\s\S]*?gpu\.resize\(self\.window_size\[0\], self\.window_size\[1\], &self\.settings\);[\s\S]*?self\.pending_resize = false;/);
  assert.match(source,/WindowEvent::RedrawRequested => \{\s*self\.render_frame\(event_loop\);/);
});

test('native background CPU and redraw scheduling use independent admission and timer wait', () => {
  const update = part('    fn update_frame(', '    fn render_frame(');
  assert.doesNotMatch(update,/set_control_flow\(ControlFlow::Poll\)/);
  assert.match(update,/if !self\.window_occluded && self\.window_size\.iter\(\)\.all\(\|size\| \*size > 0\) \{\s*self\.poll_ray_warmup\(\);/);
  const scheduling = part('    fn about_to_wait(', '    fn device_event(');
  assert.match(scheduling,/if self\.window\.is_none\(\) \{\s*event_loop\.set_control_flow\(ControlFlow::Wait\);\s*return;/);
  assert.match(scheduling,/if decision\.update \{\s*self\.update_frame\(event_loop\);/);
  assert.match(scheduling,/if decision\.redraw \{\s*if let Some\(window\) = &self\.window \{\s*window\.request_redraw\(\);/);
  assert.match(scheduling,/Some\(deadline\) => ControlFlow::WaitUntil\(deadline\)/);
  assert.match(scheduling,/None => ControlFlow::Poll/);
});

test('window context and replacement-surface lifecycle reset pacing without respawning gameplay', () => {
  const events = part('    fn window_event(', '    fn about_to_wait(');
  for (const guard of ['WindowEvent::Focused(focused) => self.window_focused = *focused',
    'WindowEvent::Occluded(occluded) => self.window_occluded = *occluded']) assert.ok(events.includes(guard));
  assert.match(events,/WindowEvent::Resized\(size\) => \{\s*self\.window_size = \[size\.width, size\.height\];\s*self\.pending_resize = true;/);
  assert.doesNotMatch(events,/gpu\.resize\(/);
  const suspended = part('    fn suspend_surface(', '    fn new(');
  assert.match(suspended,/self\.frame_pacing = frame_pacing::FramePacing::default\(\)/);
  assert.match(suspended,/self\.window_size = \[0, 0\]/);
  const resume = part('    fn resumed(', '    fn suspended(');
  assert.match(resume,/self\.window_focused = window\.has_focus\(\)/);
  assert.match(resume,/self\.frame_pacing = frame_pacing::FramePacing::default\(\)/);
  assert.doesNotMatch(resume,/self\.camera =|self\.player =/);
});
