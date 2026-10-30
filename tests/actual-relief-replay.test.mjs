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
test('captured-source field closure validates through Naga', {
  skip: !process.env.AIR_WGSL_VALIDATOR && 'AIR_WGSL_VALIDATOR required',
}, async () => {
  const replay = await buildActualReliefReplay(fixture());
  const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: replay.source,
    encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
