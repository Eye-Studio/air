import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Vulkan timeline submit keeps a live full binary-wait value array', () => {
  const source = readFileSync(new URL('../native/vendor/wgpu-hal/src/vulkan/mod.rs', import.meta.url), 'utf8');
  const submit = source.slice(source.indexOf('unsafe fn submit('), source.indexOf('unsafe fn present('));
  assert.match(submit, /let binary_wait_values;/);
  assert.match(submit, /binary_wait_values = vec!\[0; wait_semaphores.len\(\)\];/);
  assert.match(submit, /\.wait_semaphore_values\(&binary_wait_values\)/);
  assert.match(submit, /\.signal_semaphore_values\(&signal_values\)/);
  assert.ok(submit.indexOf('binary_wait_values =') < submit.indexOf('.queue_submit('));
  assert.match(submit, /Fence::TimelineSemaphore\(raw\) => \{\s+signal_semaphores.push\(raw\);\s+signal_values.push\(signal_value\)/);
  assert.match(submit, /wait_semaphores.push\(sem\)/);
});
