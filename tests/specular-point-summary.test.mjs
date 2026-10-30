import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { applySpecularPointSummaryGraph } from '../tools/candidates/specular-point-summary.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
const { ray, manifest, builder } = await loadRayTransport('specular');
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params), before = JSON.stringify(graph);
const candidate = applySpecularPointSummaryGraph(graph);

test('summary candidate changes only the canonical local reduction inside Expand', () => {
  assert.equal(JSON.stringify(graph), before);
  assert.equal(candidate.manifest, graph.manifest);
  for (const [file, source] of Object.entries(graph.files))
    if (file !== 'specular-expand.wgsl') assert.equal(candidate.files[file], source);
  const fn = (source, name) => builder.functionRange(source, name).text;
  const changed = candidate.files['specular-expand.wgsl'], original = graph.files['specular-expand.wgsl'];
  assert.equal(changed.replace(fn(changed, 'globalReliefPointLocalTrace'), fn(original, 'globalReliefPointLocalTrace')), original);
  for (const name of ['intersectGlobalReliefDistance', 'globalReliefField', 'globalReliefNormal'])
    assert.equal(fn(changed, name), fn(original, name));
  assert.throws(() => applySpecularPointSummaryGraph(candidate), /anchor/);
  for (const delta of [{ globalRelief: false }, { primaryWater: true }, { worldGeometry: false }])
    assert.throws(() => applySpecularPointSummaryGraph(manifest.buildSpecularTransportWGSL(ray, { ...params, ...delta })));
});
const validator = process.env.AIR_WGSL_VALIDATOR;
test('complete derived SpecularExpand passes Naga, not GPU cost/image validation', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const result = spawnSync(validator, [], { input: candidate.files['specular-expand.wgsl'], encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
