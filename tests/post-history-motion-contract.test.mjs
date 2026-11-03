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

test('shutter color integration helpers remain exact and synthetic-frame behavior is not replaced', () => {
  for (const name of ['clampShutterVel', 'shutterCovers', 'shutterTapAt', 'gatherShutterAxis', 'pathDenoiseColor']) {
    assert.equal(functionRange(candidate, name).text, functionRange(baseline, name).text, name);
  }
  const prefix = code => functionRange(code, 'postMain').text.split('  var color = center.rgb;')[0];
  assert.equal(prefix(candidate), prefix(baseline), 'skipScene and its old image-shift path are unchanged');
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
