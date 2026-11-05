import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/post.js', import.meta.url), 'utf8'), context);
const factory = context.window.EngineShaderChunks.webgpuPost.createPostWGSL;
const candidate = factory('rgba16float');
const baseline = readFileSync(new URL('./fixtures/post-history-before.wgsl', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const { window } = await loadRayTransport('direct');
const { functionRange } = window.EngineWgslModuleSelector;

test('frozen pre-fix oracle retains its reviewed production identity', () => {
  assert.equal(createHash('sha256').update(baseline).digest('hex'),
    '10dffb923aee138ac1fb400f3a51e23f2217a2848e010626e5505d2011321c1e');
  assert.notEqual(candidate, baseline);
});

test('post uniform and resource ABI are unchanged by internal history safety', () => {
  const uniform = code => code.match(/struct PostUniforms \{[\s\S]*?\n\};/)[0];
  const bindings = code => [...code.matchAll(/@group\(0\) @binding\(\d\)[^;]+;/g)].map(m => m[0]);
  assert.equal(uniform(candidate), uniform(baseline));
  assert.deepEqual(bindings(candidate), bindings(baseline));
  assert.equal(bindings(candidate).length, 8);
});

test('shutter helpers remain exact; synthetic prefix permits only the reset shift guard', () => {
  for (const name of ['clampShutterVel', 'shutterCovers', 'shutterTapAt', 'gatherShutterAxis', 'pathDenoiseColor']) {
    assert.equal(functionRange(candidate, name).text, functionRange(baseline, name).text, name);
  }
  const prefix = code => functionRange(code, 'postMain').text.split('  var color = center.rgb;')[0];
  const oldGuard = 'if (post.fgMode > 1.5) {';
  const newGuard = 'if (post.fgMode > 1.5 && post.resetAccum < 0.5) {';
  const original = prefix(baseline);
  assert.equal(original.split(oldGuard).length, 2, 'Frozen prefix has exactly one old shift guard');
  const expected = original.replace(oldGuard, newGuard);
  assert.equal(prefix(candidate), expected, 'Only the explicit reset guard may change in the synthetic prefix');
  assert.notEqual(prefix(candidate), original, 'The unguarded shift must not pass');
  assert.notEqual(prefix(candidate).replace('round(post.motion)', 'floor(post.motion)'), expected,
    'Unrelated synthetic-path edits are not whitelisted');
});

test('optional Naga validates both supported post storage formats',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
    for (const format of ['rgba16float', 'rgba8unorm']) {
      const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
        input: factory(format), encoding: 'utf8', windowsHide: true, timeout: 30000,
      });
      assert.equal(result.status, 0, String(result.error ?? '') + result.stdout + result.stderr);
    }
  });
