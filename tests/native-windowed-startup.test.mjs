import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('native startup explicitly requests a bounded window, not borderless fullscreen', () => {
  const source = readFileSync(new URL('../native/src/main.rs', import.meta.url), 'utf8');
  const startup = source.slice(source.indexOf('fn resumed('), source.indexOf('fn window_event('));
  assert.match(startup, /with_inner_size\(winit::dpi::LogicalSize::new\(1280\.0, 800\.0\)\)/);
  assert.match(startup, /with_fullscreen\(None\)/);
  assert.doesNotMatch(startup, /Fullscreen::Borderless|with_fullscreen\(Some/);
});
