import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {shareCoarseReliefRows} from '../shaders/webgpu/coarse-relief-row-sharing.mjs';
import {inspectWgslCallPressure} from '../tools/helpers/wgsl-call-pressure.mjs';
const h = await loadRayTransport('direct'), s = h.window.EngineWgslModuleSelector;
const graph = h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray), {
  maxSpheres:32, worldGeometry:true, globalRelief:true, primaryWater:false, cloudTransport:false,
});
const source = graph.files['direct-lighting.wgsl'];
test('shares polar first rows without changing interpolation or unrelated helpers', () => {
  const candidate = shareCoarseReliefRows(source, s);
  const before = s.functionRange(source, 'globalReliefCoarseHeight').text;
  const after = s.functionRange(candidate, 'globalReliefCoarseHeight').text;
  assert.equal((after.match(/globalReliefTexel\(/g) ?? []).length, 4);
  assert.equal(source.replace(before, ''), candidate.replace(after, ''));
  assert.ok(after.indexOf('let rowB =') > after.indexOf('return southPole'));
  const a = inspectWgslCallPressure(source, s, 'directMain');
  const b = inspectWgslCallPressure(candidate, s, 'directMain');
  assert.equal(BigInt(b.rows.find(r => r.name === 'globalReliefTexel').staticCopies) * 2n,
    BigInt(a.rows.find(r => r.name === 'globalReliefTexel').staticCopies));
  assert.throws(() => shareCoarseReliefRows(source.replace('let y = clamp(rawY, 0.0, h - 1.0);',
    'let y = rawY;'), s), /invariant/);
});
const validator = 'native/target/debug/wgsl-validate.exe';
test('candidate full Direct stage validates through Naga', {skip:!existsSync(validator)}, () => {
  const r = spawnSync(validator, [], {input:shareCoarseReliefRows(source, s), encoding:'utf8',
    windowsHide:true, timeout:30000});
  assert.ifError(r.error); assert.equal(r.status, 0, r.stdout + r.stderr);
});
