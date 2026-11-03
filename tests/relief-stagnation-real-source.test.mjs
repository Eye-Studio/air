import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildRealReliefStagnationSource } from '../tools/relief-stagnation-real-source.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

test('paired real-field probe preserves production root and changes only the candidate exit', async () => {
  const { ray, builder } = await loadRayTransport('specular');
  const canonical = ray.createGlobalReliefWGSL();
  const before = builder.functionRange(canonical, 'intersectGlobalReliefDistance').text;
  const code = await buildRealReliefStagnationSource();
  assert.equal(builder.functionRange(code, 'intersectGlobalReliefDistance').text, before);
  const candidate = builder.functionRange(code, 'candidateReliefDistance').text;
  assert.equal(candidate.replace('fn candidateReliefDistance(', 'fn intersectGlobalReliefDistance(')
    .replace('\n    if (!retryConservative && tNext == t) { return miss; }', ''), before);
  assert.equal(ray.createGlobalReliefWGSL(), canonical);
  const field = builder.functionRange(canonical, 'globalReliefTraceSample').text;
  assert.equal(builder.functionRange(code, 'globalReliefTraceSample').text.replace('{\n  fieldCalls++;', '{'), field);
  assert.match(code, /@binding\(18\).*globalRelief/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('actual paired production-field shader validates through Naga', { skip: !validator || !existsSync(validator) }, async () => {
  const checked = spawnSync(validator, [], { input: await buildRealReliefStagnationSource(), encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ifError(checked.error);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});
