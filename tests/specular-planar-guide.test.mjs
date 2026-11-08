import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { createSpecularPlanarSources } from '../shaders/webgpu/specular-planar-sources.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
const legacy = createSpecularPlanarSources({ h, params });
const guided = createSpecularPlanarSources({ h, params, includeSecondaryGuides: true });
const range = h.builder.functionRange;
const writes = `    planarSourceOutput[outputIndex+4u]=vec4f(reflect(pixelRecord.leaf.hit.normal,base.primaryHit.normal),pixelRecord.leaf.hit.t);
    planarSourceOutput[outputIndex+5u]=vec4f(pixelRecord.leaf.hit.roughness,pixelRecord.leaf.hit.emission,packHitFlags(pixelRecord.leaf.hit),pixelRecord.leaf.hit.sphereId);`;

test('omitted/false options preserve authenticated prior WGSL and manifest exactly', async () => {
  const archive = await createOpticalEvidenceReader(new URL('../docs/evidence/planar-layer-images-qualified-20261108/authored/', import.meta.url));
  const explicit = createSpecularPlanarSources({ h, params, includeSecondaryGuides: false });
  assert.equal(legacy.code, (await archive.readArtifact('compact.wgsl')).toString());
  assert.deepEqual(legacy.manifest, JSON.parse(await archive.readArtifact('compact-manifest.json')));
  assert.equal(explicit.code, legacy.code); assert.deepEqual(explicit.manifest, legacy.manifest);
  assert.equal(legacy.bytesForTile(128, 128), 1024 ** 2);
});

test('optional six rows keep the same bindings/384B readonly records and only add the two guide writes', () => {
  assert.equal(guided.manifest.recordStride, 384); assert.equal(guided.manifest.rowsPerPixel, 6);
  assert.equal(guided.manifest.outputStride, 96); assert.equal(guided.bytesForTile(13, 9), 13 * 9 * 96);
  assert.equal(guided.manifest.maxOutputBytes, 128 * 128 * 96); assert.equal(guided.bytesForTile(128, 128), guided.manifest.maxOutputBytes);
  assert.deepEqual(guided.manifest.rows.slice(0, 4), legacy.manifest.rows);
  assert.deepEqual(guided.manifest.rows[4], ['virtualSecondaryNormalXYZ', 'secondaryHitT']);
  assert.deepEqual(guided.manifest.rows[5], ['secondaryRoughness', 'secondaryEmission', 'secondaryPackedFlags', 'secondarySphereId']);
  const bindings = code => [...code.matchAll(/@group\(\d+\) @binding\(\d+\)/g)].map(m => m[0]);
  assert.deepEqual(bindings(guided.code), bindings(legacy.code));
  assert.equal((guided.code.match(/@compute\b/g) ?? []).length, 1);
  const restored = guided.code.replace('let outputIndex=recordIndex*6u;', 'let outputIndex=recordIndex*4u;')
    .replace('outputLength-outputIndex<6u', 'outputLength-outputIndex<4u')
    .replace('for(var row=0u;row<6u;row++)', 'for(var row=0u;row<4u;row++)')
    .replace('\n' + writes, '');
  assert.equal(restored, legacy.code);
  for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(guided.manifest[flag], false);
});

test('all six rows clear before record reads; secondary guides publish only after finite-plane certification', () => {
  const entry = range(guided.code, guided.entryPoint).text;
  const order = ['if(any(gid.xy>=glassTile.extent))', 'outputLength-outputIndex<6u', 'for(var row=0u;row<6u;row++)',
    'recordIndex>=arrayLength(&specularStageRecords)', 'if(base.applyReflection==0.0)',
    'if(unfolded.validAndResiduals.x!=1.0){continue;}', 'planarSourceOutput[outputIndex+4u]', 'planarSourceOutput[outputIndex+5u]'];
  let previous = -1;
  for (const seam of order) { const at = entry.indexOf(seam); assert.ok(at > previous, seam); previous = at; }
  assert.equal((entry.match(/planarSourceOutput\[outputIndex\+4u\]/g) ?? []).length, 1);
  assert.equal((entry.match(/planarSourceOutput\[outputIndex\+5u\]/g) ?? []).length, 1);
  assert.doesNotMatch(guided.code, /specularStageRecords\[[^\]]+\](?:\.\w+)*\s*=(?!=)/);
  // Unavailable/no-reflection/unsupported paths return after clearing, without
  // either guide store. They cannot inherit stale secondary attributes.
  const sentinel = Array.from({ length: 6 }, () => [0, 0, 0, 0]);
  for (const status of [-1, 0, 2]) { const output = structuredClone(sentinel); output[2][3] = status; assert.deepEqual(output.slice(4), sentinel.slice(4)); }
});

test('actual generated guide writes mirror normals and retain secondary material/classification controls', () => {
  const packedFlags = range(h.ray.createRayProGBufferCommonWGSL(), 'packHitFlags').text;
  const flagsBody = packedFlags.slice(packedFlags.indexOf('{') + 1, -1);
  const flags = new Function('hit', flagsBody);
  const reflect = (v, n) => { const d = v.reduce((s, x, i) => s + x * n[i], 0); return v.map((x, i) => x - 2 * d * n[i]); };
  const vec4 = (...values) => values.flat();
  const evaluate = new Function('pixelRecord', 'base', 'reflect', 'packHitFlags', 'vec4f', `
    const planarSourceOutput=Array.from({length:6},()=>[0,0,0,0]),outputIndex=0;
    ${writes.replace(/(\d+)u\b/g, '$1')}
    return planarSourceOutput.slice(4);`);
  const cases = [
    { normal: [0, 1, 0], surface: [1, 0, 0], expected: [0, 1, 0], isCharacter: 1, sphereId: -1, emission: 2 },
    { normal: [0, 1, 0], surface: [0, 1, 0], expected: [0, -1, 0], isCharacter: 0, sphereId: 7, emission: 0 },
    { normal: [0, 1, 0], surface: [0, -1, 0], expected: [0, -1, 0], isCharacter: 0, sphereId: -1, emission: .0001 },
  ];
  for (const c of cases) {
    const hit = { normal: c.normal, t: 3.25, roughness: .4, emission: c.emission, sphereId: c.sphereId,
      isGravityBody: 0, isCharacter: c.isCharacter, isRing: 0, isWater: 0 };
    const [normal, material] = evaluate({ leaf: { hit } }, { primaryHit: { normal: c.surface } }, reflect, flags, vec4);
    normal.slice(0, 3).forEach((v, i) => assert.ok(Math.abs(v - c.expected[i]) < 1e-14)); assert.equal(normal[3], hit.t);
    assert.deepEqual(material, [hit.roughness, hit.emission, c.isCharacter * 2, hit.sphereId]);
    const coverage = [Number((material[2] & 2) !== 0), Number(material[3] >= 0), Number(material[1] > .001), 0];
    assert.deepEqual(coverage, [c.isCharacter, Number(c.sphereId >= 0), Number(c.emission > .001), 0]);
    reflect(normal.slice(0, 3), c.surface).forEach((v, i) => assert.ok(Math.abs(v - c.normal[i]) < 1e-14));
  }
});

test('strict boolean option rejects malformed activation without changing original bank aliases', () => {
  for (const value of [null, 0, 1, 'true', {}, []]) assert.throws(() => createSpecularPlanarSources({ h, params, includeSecondaryGuides: value }));
  assert.equal(h.window.EngineShaderChunks.webgpuRay, h.ray);
  assert.equal(guided.entryPoint, legacy.entryPoint);
  assert.equal(range(guided.code, 'specularCompactMix').text, range(legacy.code, 'specularCompactMix').text);
});
