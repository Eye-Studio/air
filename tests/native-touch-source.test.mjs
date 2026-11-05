import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

// Source contracts only: these checks do not execute winit, egui or simulation.
const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const app = read('native/src/lib.rs');
const input = read('native/src/input.rs');
const camera = read('native/src/camera.rs');
const ui = read('native/src/ui/mod.rs');
const touch = read('native/src/touch.rs');

function method(source, name) {
  const start = source.search(new RegExp(`^    (?:pub )?fn ${name}\\b`, 'm'));
  assert.notEqual(start, -1, `missing method ${name}`);
  const tail = source.slice(start + 1);
  const next = tail.search(/^    (?:pub )?fn \w+\b/m);
  return source.slice(start, next < 0 ? undefined : start + 1 + next);
}

function before(source, first, second) {
  const a = source.indexOf(first);
  const b = source.indexOf(second);
  assert.ok(a >= 0 && b >= 0 && a < b, `${first} must precede ${second}`);
}

function rustFiles(dir) {
  return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    return entry.isDirectory() ? rustFiles(path) : path.endsWith('.rs') ? [path] : [];
  });
}

test('gameplay touch ownership routes before egui with logical-point admission', () => {
  const events = method(app, 'window_event');
  before(events, 'WindowEvent::Touch(touch)', 'ui.on_window_event(window, &event)');
  before(events, 'self.input.route_touch(touch, viewport, scale, zone)', 'ui.on_window_event(window, &event)');
  assert.match(events, /self\.mode == AppMode::Playing && !self\.settings_open/);
  assert.match(events, /ui::gameplay_touch_zone\(&ui\.ctx, point, viewport\)/);
  assert.match(events, /touch\.location\.x \/ scale, touch\.location\.y \/ scale/);
  assert.match(events, /if self\.input\.route_touch\([^)]*\)\s*\{\s*window\.request_redraw\(\);\s*return;/);
  assert.match(ui, /layer_id_at[\s\S]*layer\.order != egui::Order::Background/);
  assert.match(ui, /Some\(TouchZone::Movement\)/);
  assert.match(ui, /Some\(TouchZone::Look\)/);
  const route = method(input, 'route_touch');
  assert.match(route, /event\.phase == TouchPhase::Started && !self\.touch_sequences\.contains_key\(&key\)/);
  assert.match(route, /let key = \(event\.device_id, event\.id\)/);
});

test('look is drained once and applied through the mouse controller before simulation', () => {
  const update = method(app, 'update_frame');
  assert.equal(update.match(/take_touch_look_delta\(\)/g)?.length, 1);
  assert.match(update, /if self\.mode == AppMode::Playing && !self\.settings_open\s*\{\s*self\.camera\.apply_mouse_look\(touch_look\[0\], touch_look\[1\]\)/);
  before(update, 'take_touch_look_delta()', 'self.camera.apply_mouse_look(');
  before(update, 'self.camera.apply_mouse_look(', 'let now = Instant::now()');
  before(update, 'self.camera.apply_mouse_look(', 'player.advance(');
  before(update, 'self.camera.apply_mouse_look(', 'rocket.advance(');
  assert.match(method(input, 'take_touch_look_delta'), /TouchReducer::drain_look_delta/);
  assert.match(method(touch, 'drain_look_delta'), /std::mem::replace\(&mut self\.look_delta, \[0\.0; 2\]\)/);
});

test('touch and keyboard share movement, vertical and player controller paths', () => {
  const axes = method(input, 'movement_axes');
  assert.match(axes, /key_d\(self\)[\s\S]*key_a\(self\)[\s\S]*touch\[0\]/);
  assert.match(axes, /key_w\(self\)[\s\S]*key_s\(self\)[\s\S]*touch\[1\]/);
  const update = method(camera, 'update');
  assert.match(update, /input\.movement_axes\(\)/);
  assert.match(update, /input\.vertical_axis\(\)/);
  assert.match(update, /if length > 1\.0/);
  assert.match(method(app, 'update_frame'), /player\.advance\([\s\S]*?self\.input\.movement_axes\(\)/);
  assert.match(app, /self\.input\.set_touch_vertical\(touch_vertical\)/);
  assert.match(app, /if request_touch_jump\s*\{\s*self\.input\.request_jump\(\)/);
});

test('scene, camera and modal transitions reset touch intents', () => {
  for (const name of ['begin_scene_load', 'finish_enter_scene', 'return_to_menu', 'toggle_camera']) {
    assert.match(method(app, name), /self\.input\.reset_touch\(\)/, name);
  }
  assert.match(method(app, 'update_frame'), /if self\.input\.take_tab\(\)\s*\{\s*self\.settings_open = !self\.settings_open;\s*self\.input\.reset_touch\(\)/);
  assert.match(app, /if settings_visible != settings_open\s*\{\s*self\.settings_open = settings_visible;\s*self\.input\.reset_touch\(\)/);
  assert.match(app, /if request_settings_toggle\s*\{\s*self\.settings_open = !self\.settings_open;\s*self\.input\.reset_touch\(\)/);
  assert.match(input, /WindowEvent::Focused\(false\) =>\s*\{\s*self\.reset_touch\(\);\s*self\.touch_sequences\.clear\(\)/);
  assert.match(app, /WindowEvent::ScaleFactorChanged \{ \.\. \} =>\s*\{\s*self\.input\.reset_touch\(\)/);
  const reset = method(input, 'reset_touch');
  assert.match(reset, /reducer\.reset\(\)/);
  assert.match(reset, /self\.touch_vertical = 0\.0/);
  assert.doesNotMatch(reset, /touch_sequences\.clear/);
});

test('all path-importing probes declare the canonical touch module', () => {
  const probes = rustFiles('native/src/bin').filter((path) => /#\[path\s*=\s*"[^"\n]*(?:input\.rs|camera\.rs|ui\/mod\.rs)"\]/.test(read(path)));
  assert.ok(probes.length >= 3, 'expected existing input/camera probes');
  for (const path of probes) {
    const source = read(path);
    assert.match(source, /#\[path = "\.\.\/touch\.rs"\]\s*mod touch;/, path);
    assert.equal(source.match(/\bmod touch;/g)?.length, 1, path);
  }
});

test('platform hosts do not duplicate the shared touch reducer or routing', () => {
  assert.match(app, /^mod touch;/m);
  assert.match(input, /use crate::touch::\{[^}]*TouchReducer[^}]*\}/);
  assert.match(ui, /use crate::touch::\{[^}]*TouchZone[^}]*\}/);
  for (const path of ['native/src/main.rs', ...rustFiles('native/src/platform')]) {
    assert.doesNotMatch(read(path), /\b(?:struct TouchReducer|enum TouchZone|fn route_touch|WindowEvent::Touch|TouchPhase::)/, path);
  }
});
