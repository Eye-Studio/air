import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalTransportAov } from '../shaders/webgpu/optical-transport-aov.mjs';
import { createPlanarOpticalSourceWGSL } from '../shaders/webgpu/planar-optical-source.mjs';
import { createSpecularPlanarSources } from '../shaders/webgpu/specular-planar-sources.mjs';

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
const aov = createOpticalTransportAov({ h, params, role: 'specular', sampleStep: 1 });
const result = createSpecularPlanarSources({ h, params }), code = result.code;
const range = h.builder.functionRange;

test('compact tile-local ABI has 384B input, 64B output and explicitly certified 48-face uniform', () => {
  assert.equal(result.entryPoint, 'specularPlanarSourcesMain');
  for (const [key, value] of Object.entries({ recordStride: 384, outputStride: 64, faceStride: 64,
    maxFaces: 48, uniformBytes: 3088, maxOutputBytes: 1024 ** 2, directionTolerance: 1e-4 }))
    assert.equal(result.manifest[key], value);
  assert.equal(result.bytesForTile(13, 9), 13 * 9 * 64); assert.equal(result.bytesForTile(128, 128), 1024 ** 2);
  for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(result.manifest[flag], false);
  assert.equal(result.manifest.callerCertifiedFiniteFacesRequired, true);
  assert.match(code, /struct PlanarFaces \{ counts:vec4u, faces:array<PlanarFace,48>, \}/);
  assert.match(code, /@group\(2\) @binding\(2\) var<uniform> planarSourceFaces:PlanarFaces/);
  assert.match(code, /@group\(1\) @binding\(15\) var<storage,read_write> planarSourceOutput/);
  assert.match(code, /var<storage, read> specularStageRecords: array<SpecularCompactPixel>/);
});

test('one new compute entry replaces the whole AOV entry; canonical helper math is byte-identical', () => {
  assert.equal((code.match(/@compute\b/g) ?? []).length, 1);
  assert.match(code, /@compute @workgroup_size\(8,8\)\s+fn specularPlanarSourcesMain/);
  assert.doesNotMatch(code, /fn opticalTransportAovMain|opticalAovOutput|@group\(3\)|textureStore\(|traceScene\(/);
  for (const name of [...code.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1])) {
    if (['specularPlanarSourcesMain', 'planarSourceForFace'].includes(name)) continue;
    const expected = name === 'planarOpticalSource' ? createPlanarOpticalSourceWGSL() : aov.code;
    assert.equal(range(code, name).text, range(expected, name).text, name);
  }
  assert.doesNotMatch(code, /specularStageRecords\[[^\]]+\](?:\.\w+)*\s*=(?!=)/);
});

test('output clear and unavailable sentinel precede all record reads; partial workgroups cannot clobber', () => {
  const entry = range(code, result.entryPoint).text;
  const seams = ['if(any(gid.xy>=glassTile.extent))', 'let outputIndex=recordIndex*4u',
    'outputLength-outputIndex<4u', 'for(var row=0u;row<4u;row++)', 'vec4f(0.0,0.0,0.0,-1.0)',
    'glassTile.extent>size-glassTile.origin', 'recordIndex>=arrayLength(&specularStageRecords)',
    'specularStageRecords[recordIndex].isSpecular'];
  let previous = -1;
  for (const seam of seams) { const at = entry.indexOf(seam); assert.ok(at > previous, seam); previous = at; }
  assert.match(entry, /glassTile.extent>vec2u\(128u\)/);
  assert.ok(entry.indexOf('base.applyReflection==0.0') < entry.indexOf('pixelRecord.leaf.hit.t'));
});

test('explicit no-reflection/unsupported/split routes preserve canonical mixed radiance and positive components', () => {
  const entry = range(code, result.entryPoint).text;
  assert.match(entry, /let mixed=specularCompactMix\(pixelRecord\)/);
  assert.match(entry, /planarSourceOutput\[outputIndex\]=vec4f\(mixed,base.primaryHit.t\)/);
  assert.match(entry, /vec4f\(mixed,0.0\)/); assert.match(entry, /vec4f\(mixed,2.0\)/);
  assert.match(entry, /vec4f\(mixed,1.0\)/);
  assert.match(entry, /base.baseColor\*\(1.0-a\)/); assert.match(entry, /opticalAovReflection\*a/);
  assert.match(entry, /base.baseColor>=vec3f\(0.0\)/);
  assert.match(entry, /opticalAovReflection>=vec3f\(0.0\)/);
  assert.match(entry, /unfolded.relativePositionAndDistance.xyz,a/);
  assert.ok(entry.indexOf('packHitFlags(base.primaryHit)!=0.0||base.primaryHit.sphereId!=-1.0') < entry.indexOf('planarSourceForFace('));
  assert.match(entry, /counts.x>48u\|\|any\(planarSourceFaces.counts.yzw!=vec3u\(0u\)\)/);
});

test('finite face tangential membership and signed normal/path checks use the shared half-bias helper', () => {
  const face = range(code, 'planarSourceForFace').text;
  assert.match(face, /let q=base.camPos\+base.rd\*base.primaryHit.t/);
  assert.match(face, /abs\(dot\(delta,tx\)\)>face.centerHalfX.w\+pt/);
  assert.match(face, /abs\(dot\(delta,ty\)\)>face.tangentXHalfY.w\+pt/);
  assert.match(face, /vec4f\(base.primaryHit.normal,face.tangentYBias.w\)/);
  assert.match(face, /vec4f\(base.reflDir,0.0001\)/);
  assert.match(face, /vec4f\(face.centerHalfX.xyz,1.0\),vec4f\(n,1.0\)/);
  assert.match(face, /abs\(dot\(tx,n\)\)>0.0001/);
  assert.equal(range(code, 'planarOpticalSource').text, range(createPlanarOpticalSourceWGSL(), 'planarOpticalSource').text);
});

test('original bank/AOV stay untouched; unsupported profiles, sizes and entry seam drift reject', () => {
  assert.equal(h.window.EngineShaderChunks.webgpuRay, h.ray);
  assert.equal(range(aov.code, 'specularCompactMix').text, range(code, 'specularCompactMix').text);
  assert.equal((aov.code.match(/@compute\b/g) ?? []).length, 1);
  for (const args of [[0, 1], [129, 1], [1.5, 1], [1, null]]) assert.throws(() => result.bytesForTile(...args));
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred'])
    assert.throws(() => createSpecularPlanarSources({ h, params: { ...params, [key]: true } }));
  assert.throws(() => createSpecularPlanarSources({ h, params: { ...params, lineLighting: 1 } }));
  const bad = { ...h, builder: { ...h.builder, functionRange: (source, name) => {
    const found = range(source, name);
    return name === 'opticalTransportAovMain' ? { ...found, text: found.text + '\n// drift' } : found;
  } } };
  assert.throws(() => createSpecularPlanarSources({ h: bad, params }), /seam drift/);
});
