import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const renderer = readFileSync(new URL('native/src/gfx/renderer.rs', root), 'utf8').replaceAll('\r\n', '\n');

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
  assert.doesNotMatch(body, /get_current_texture\(\)\?;\s*let acquired_at[\s\S]*?Pro frame admission/);
  assert.ok(
    body.indexOf('Pro frame admission') < body.indexOf('get_current_texture()'),
    'swapchain acquire must follow Pro frame admission error site',
  );
  const admissionReturn = body.match(/Pro frame admission[\s\S]*?return Err\(wgpu::SurfaceError::Other\)/);
  assert.ok(admissionReturn);
  assert.doesNotMatch(admissionReturn[0], /get_current_texture/);
  assert.doesNotMatch(admissionReturn[0], /\.present\(/);
  assert.doesNotMatch(admissionReturn[0], /queue\.submit/);
  assert.ok(body.indexOf('post-pass') < body.indexOf('get_current_texture()'));
  assert.ok(body.indexOf('get_current_texture()') < body.indexOf('blit-pass'));
  assert.ok(body.indexOf('get_current_texture()') < body.indexOf('menu-clear'));
  assert.ok(body.indexOf('output.present()') > body.indexOf('queue.submit'));
});

test('native render CPU profile splits admission from swapchain presentation encode', () => {
  const body = renderBody();
  assert.match(body, /let admitted_at = std::time::Instant::now\(\);\s*let output = self\.surface\.get_current_texture\(\)\?;/);
  assert.match(body, /ms\(acquired_at - admitted_at\)/);
  assert.match(body, /ms\(\(admitted_at - character_at\) \+ \(encoded_at - acquired_at\)\)/);
});
