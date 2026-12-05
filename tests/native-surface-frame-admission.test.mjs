import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const renderer = readFileSync(new URL('native/src/gfx/renderer.rs', root), 'utf8').replaceAll('\r\n', '\n');
const lib = readFileSync(new URL('native/src/lib.rs', root), 'utf8').replaceAll('\r\n', '\n');

function renderBody() {
  const start = renderer.indexOf('pub fn render(');
  assert.ok(start >= 0);
  const tail = renderer.slice(start);
  const end = tail.indexOf('\n}\n');
  assert.ok(end > 0, 'render must be bounded');
  return tail.slice(0, end);
}

test('native render acquires swapchain only after fallible Pro admission succeeds', () => {
  const body = renderBody();
  assert.doesNotMatch(body, /get_current_texture\(\)[\s\S]*?Pro frame admission/);
  assert.ok(
    body.indexOf('FrameAdmissionKind::ProFrameEncode') < body.indexOf('get_current_texture()'),
    'swapchain acquire must follow Pro frame admission error site',
  );
  const admissionReturn = body.match(
    /return Err\(admission_error\(\s*FrameAdmissionKind::ProFrameEncode[\s\S]{0,200}?\);/,
  );
  assert.ok(admissionReturn, 'Pro admission must return typed admission_error');
  assert.doesNotMatch(admissionReturn[0], /get_current_texture/);
  assert.doesNotMatch(admissionReturn[0], /\.present\(/);
  assert.doesNotMatch(admissionReturn[0], /queue\.submit/);
  assert.ok(body.indexOf('post-pass') < body.indexOf('get_current_texture()'));
  assert.ok(body.indexOf('get_current_texture()') < body.indexOf('blit-pass'));
  assert.ok(body.indexOf('get_current_texture()') < body.indexOf('menu-clear'));
  assert.ok(body.indexOf('output.present()') > body.indexOf('queue.submit'));
});

test('native render maps admission and acquire failures to distinct RenderError variants', () => {
  const body = renderBody();
  assert.match(renderer, /pub enum RenderError/);
  assert.match(renderer, /Admission\(FrameAdmissionError\)/);
  assert.match(renderer, /Acquire\(wgpu::SurfaceError\)/);
  assert.match(body, /map_err\(RenderError::Acquire\)/);
  assert.doesNotMatch(body, /return Err\(wgpu::SurfaceError::Other\)/);
  assert.match(lib, /fn finish_render_frame\(/);
  assert.match(lib, /fn apply_render_frame_error\(/);
  assert.match(lib, /Frame admission rejected/);
  assert.match(lib, /no automatic device restart/);
});

test('native render CPU profile splits admission from swapchain presentation encode', () => {
  const body = renderBody();
  assert.match(
    body,
    /let admitted_at = std::time::Instant::now\(\);\s*let output = self[\s\S]*?get_current_texture\(\)/,
  );
  assert.match(body, /ms\(acquired_at - admitted_at\)/);
  assert.match(body, /ms\(\(admitted_at - character_at\) \+ \(encoded_at - acquired_at\)\)/);
});

test('native host applies bounded surface recovery policy for both render callers', () => {
  assert.equal((lib.match(/let result = gpu\.render\(/g) ?? []).length, 2);
  assert.equal((lib.match(/self\.finish_render_frame\(result\);/g) ?? []).length, 2);
  assert.match(lib, /surface_acquire_policy\(/);
  assert.match(lib, /reconfigure_for_current_window\(/);
  assert.match(lib, /surface_recovery_pending = false/);
  assert.match(lib, /wgpu::SurfaceError::Timeout => SurfaceAcquirePolicy::SkipFrame/);
});
