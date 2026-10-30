import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildActualReliefReplay } from '../tools/candidates/actual-relief-replay.mjs';

const { manifest: factory, ray } = await loadRayTransport('specular');
const graph = factory.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
function fixture() {
  const scratch = new Uint8Array(384), tile = new Uint8Array(16);
  const view = new DataView(scratch.buffer), t = new DataView(tile.buffer);
  const pixel = graph.manifest.layouts.SpecularCompactPixel, base = graph.manifest.layouts.SpecularStageBase;
  const offset = (layout, key) => layout.members.find(m => m.name === key).offset;
  view.setFloat32(offset(pixel, 'isSpecular'), 1, true);
  view.setFloat32(offset(pixel, 'base') + offset(base, 'applyReflection'), 1, true);
  view.setFloat32(offset(pixel, 'base') + offset(base, 'reflDir') + 4, -1, true);
  [3, 4, 1, 1].forEach((v, i) => t.setUint32(i * 4, v, true));
  return { metadata: { manifest: graph.manifest }, sections: { scratch, tile,
    uniforms: new Uint8Array(1536), relief: new Uint8Array(64),
    expand: new TextEncoder().encode(graph.files['specular-expand.wgsl']) } };
}
test('replay selects captured field closure and uniform getters without substituting a synthetic camera', async () => {
  const f = fixture(), result = await buildActualReliefReplay(f);
  assert.deepEqual(Array.from(result.pixelIds), [3, 4]);
  assert.equal(result.rays[5], -1);
  assert.match(result.source, /capturedReliefQueries\+\+/);
  assert.match(result.source, /fn uCamPos\(\).*u\.camPosFov\.xyz/);
  assert.match(result.source, /0\.01,1\.0e12/);
  assert.doesNotMatch(result.source, /fn specularExpandMain\(/);
  assert.equal((result.source.match(/@compute/g) || []).length, 1);
  f.sections.uniforms.fill(11); f.sections.relief.fill(22);
  assert.equal(result.uniforms[0], 0); assert.equal(result.relief[0], 0);
});
test('empty captured tiles cannot silently become synthetic replay workloads', async () => {
  const f = fixture(); f.sections.scratch.fill(0);
  await assert.rejects(buildActualReliefReplay(f), /no eligible/);
});

test('Sun-direction diagnostic explicitly labels counterfactual queries and retains captured input bytes', async () => {
  const original = await buildActualReliefReplay(fixture());
  const result = await buildActualReliefReplay(fixture(), { directionMode: 'sun-at-captured-origins' });
  assert.equal(original.directionMode, 'captured');
  assert.equal(result.directionMode, 'sun-at-captured-origins');
  assert.deepEqual(result.rays, original.rays);
  assert.deepEqual(result.pixelIds, original.pixelIds);
  assert.deepEqual(result.uniforms, original.uniforms);
  assert.match(result.scope, /COUNTERFACTUAL.*not actual solar/);
  assert.match(result.source, /let queryDirection = normalize\(sun\)/);
  assert.match(result.source, /ray\.origin\.xyz,queryDirection,0\.01,1\.0e12/);
  assert.match(result.source, /capturedReliefResults\[id.x\]=vec4f\(-1.0,-1.0,0.0,-1234.0\)/);
  assert.doesNotMatch(original.source, /queryDirection|Counterfactual/);
});

test('diagnostic direction modes cannot silently relabel actual traces or accept unknown values', async () => {
  for (const directionMode of [null, '', 'solar', false, {}])
    await assert.rejects(buildActualReliefReplay(fixture(), { directionMode }), /direction mode/);
  for (const extra of [{ traceIndices: [0] }, { diagnosticStepLimit: 16384 }])
    await assert.rejects(buildActualReliefReplay(fixture(), {
      directionMode: 'sun-at-captured-origins', ...extra,
    }), /Counterfactual direction/);
});
test('higher diagnostic budget is bounded to explicitly selected rays and leaves default source unchanged', async () => {
  for (const diagnosticStepLimit of [1024, 16385, Infinity, 1025.5])
    await assert.rejects(buildActualReliefReplay(fixture(), { traceIndices: [0], diagnosticStepLimit }), /diagnostic budget/);
  await assert.rejects(buildActualReliefReplay(fixture(), { diagnosticStepLimit: 16384 }), /diagnostic budget/);
  const high = await buildActualReliefReplay(fixture(), { traceIndices: [0], diagnosticStepLimit: 16384 });
  assert.equal(high.diagnosticStepLimit, 16384); assert.equal(high.trace.rowsPerRay, 4100);
  assert.match(high.source, /select\(GLOBAL_RELIEF_MAX_STEPS, 16384,/);
  const normal = await buildActualReliefReplay(fixture());
  assert.match(normal.source, /select\(GLOBAL_RELIEF_MAX_STEPS, 1024,/);
  assert.equal(normal.diagnosticStepLimit, undefined);
});
test('comparison transform cannot silently replace the field, solver or baseline with a no-op', async () => {
  await assert.rejects(buildActualReliefReplay(fixture(), { sourceTransform: false }), /transform function/);
  await assert.rejects(buildActualReliefReplay(fixture(), { sourceTransform: source => source }), /Changed bounded/);
  await assert.rejects(buildActualReliefReplay(fixture(), { sourceTransform: source => source.replace('fn globalReliefField(', 'fn renamedField(') }));
  await assert.rejects(buildActualReliefReplay(fixture(), { sourceTransform: source => source.replace('  var t = tEnter;', '  var t = tExit;') }), /canonical solver/);
  const changed = await buildActualReliefReplay(fixture(), { sourceTransform: source => source + '\n// candidate provenance only\n' });
  assert.match(changed.source, /candidate provenance only/);
});
test('captured-source field closure validates through Naga', {
  skip: !process.env.AIR_WGSL_VALIDATOR && 'AIR_WGSL_VALIDATOR required',
}, async () => {
  const replay = await buildActualReliefReplay(fixture());
  const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: replay.source,
    encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const sun = await buildActualReliefReplay(fixture(), { directionMode: 'sun-at-captured-origins' });
  const sunResult = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: sun.source,
    encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(sunResult.error);
  assert.equal(sunResult.status, 0, sunResult.stdout + sunResult.stderr);
});
