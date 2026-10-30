import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildPrimaryReliefReplay } from '../tools/candidates/primary-relief-replay.mjs';
import { decodeTransportWorkload } from '../tools/candidates/transport-workload-binary.mjs';
import { applyParentERPDirectionalSource } from '../tools/candidates/parent-erp-directional.mjs';

const { manifest, ray } = await loadRayTransport('specular');
const graph = manifest.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
const context = { window: {} }; vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const { functionRange } = context.window.EngineWgslModuleSelector;
const encode = text => new TextEncoder().encode(text);
const decode = bytes => new TextDecoder().decode(bytes);
function fixture(width = 9, height = 7) {
  const u = new Float32Array(384);
  u[0] = width; u[1] = height; u[7] = 60; u[74] = -1; u[76] = 1; u[81] = 1;
  u[89] = 6371000; u[119] = -1;
  return { metadata: { viewWidth: width, viewHeight: height }, sections: {
    uniforms: new Uint8Array(u.buffer), relief: new Uint8Array(64),
    prepare: encode(graph.files['specular-prepare.wgsl']), expand: encode(graph.files['specular-expand.wgsl']),
  } };
}

test('primary replay retains exact camera helpers, field/solver and uniform ABI without transport roots', async () => {
  const f = fixture(), result = await buildPrimaryReliefReplay(f);
  for (const name of ['proCameraRay', 'proScreenUv', 'coverageSampleFramebufferOffset'])
    assert.equal(functionRange(result.source, name).text, functionRange(decode(f.sections.prepare), name).text);
  for (const name of ['globalReliefField', 'intersectGlobalReliefDistance'])
    assert.equal(functionRange(result.source, name).text, functionRange(decode(f.sections.expand), name).text);
  assert.match(result.source, /intersectGlobalReliefDistance\(uCamPos\(\),rd,0\.01,1\.0e12\)/);
  assert.match(result.source, /proScreenUv\(pixel,vec2u\(uResolution\(\)\)\),vec2f\(0\.0\),0\.0/);
  assert.match(result.source, /capturedReliefQueries\+\+/);
  assert.match(result.source, /vec4f\(distance,f32\(capturedReliefQueries\),0\.0,1234\.0\)/);
  assert.equal((result.source.match(/@compute/g) || []).length, 1);
  assert.doesNotMatch(result.source, /fn specular(?:Prepare|Expand)Main|fn intersectGravityBodyHit/);
  assert.match(result.scope, /NOT logged.*excludes nearest-object/);
  assert.equal(result.entryPoint, 'capturedReliefMain');
});

test('integer strata are row-major, unique and bounded even at maximum dimensions', async () => {
  for (const [width, height] of [[1, 1], [9, 7], [129, 97], [16384, 16384]]) {
    const r = await buildPrimaryReliefReplay(fixture(width, height));
    const cols = Math.min(width, 128), rows = Math.min(height, 96);
    assert.equal(r.rays.length, cols * rows * 8);
    assert.equal(r.counts.active, cols * rows);
    const seen = new Set();
    for (let i = 0; i < cols * rows; i++) {
      const x = Math.floor((i % cols + 0.5) * width / cols);
      const y = Math.floor((Math.floor(i / cols) + 0.5) * height / rows);
      assert.deepEqual(Array.from(r.pixelIds.subarray(i * 2, i * 2 + 2)), [x, y]);
      assert.deepEqual(Array.from(r.rays.subarray(i * 8, i * 8 + 8)), [x, y, 0, 1, 0, 0, 0, 0]);
      seen.add(x + ',' + y);
    }
    assert.equal(seen.size, cols * rows);
  }
});

test('capture bytes and metadata snapshot precede async loading and preserve raw bits', async () => {
  const f = fixture(); new DataView(f.sections.uniforms.buffer).setUint32(130 * 4, 0x7fc01234, true);
  const expected = f.sections.uniforms.slice(), pending = buildPrimaryReliefReplay(f);
  f.sections.uniforms.fill(255); f.sections.relief.fill(255); f.sections.prepare.fill(255);
  f.metadata.viewWidth = 100;
  const r = await pending;
  assert.deepEqual(r.uniforms, expected); assert.equal(r.relief[0], 0);
});

test('invalid dimensions, mono ownership, bytes and finite camera inputs fail closed', async () => {
  for (const change of [f => f.metadata.viewWidth = 0, f => f.metadata.viewHeight = 16385,
    f => f.metadata.mono = false, f => f.metadata.eyeIndex = 1,
    f => new DataView(f.sections.uniforms.buffer).setFloat32(0, 10, true),
    f => new DataView(f.sections.uniforms.buffer).setFloat32(8, 1, true),
    f => new DataView(f.sections.uniforms.buffer).setFloat32(16, NaN, true),
    f => new DataView(f.sections.uniforms.buffer).setFloat32(89 * 4, Infinity, true),
    f => f.sections.uniforms = new Uint8Array(64), f => f.sections.relief = new Uint8Array(65),
    f => f.sections.prepare = new Uint8Array(2 * 1024 * 1024 + 1)]) {
    const f = fixture(); change(f); await assert.rejects(buildPrimaryReliefReplay(f));
  }
});

test('conflicting duplicate helpers, missing dependencies and mismatched frames reject', async () => {
  const duplicate = fixture();
  const helper = functionRange(decode(duplicate.sections.prepare), 'proScreenUv').text;
  let expand = decode(duplicate.sections.expand);
  if (!/fn proScreenUv\(/.test(expand)) expand += '\n' + helper;
  duplicate.sections.expand = encode(expand);
  assert.ok((await buildPrimaryReliefReplay(duplicate)).source.includes(helper));
  duplicate.sections.prepare = encode(decode(duplicate.sections.prepare).replace('let coverage =', 'let coverageChanged ='));
  await assert.rejects(buildPrimaryReliefReplay(duplicate), /Captured helper mismatch/);
  for (const edit of [s => s.replace('fn proCameraRay(', 'fn missingCameraRay('),
    s => s.replace('fn uAperture(', 'fn missingAperture('),
    s => s.replace('resolutionEyeTime: vec4f', 'wrongResolution: vec4f')]) {
    const f = fixture(); f.sections.prepare = encode(edit(decode(f.sections.prepare)));
    await assert.rejects(buildPrimaryReliefReplay(f));
  }
});

test('candidate hook preserves canonical math and rejects no-op, solver and ABI drift', async () => {
  for (const sourceTransform of [false, s => s, s => s.replace('var t = tEnter;', 'var t = tExit;'),
    s => s.replace('fn globalReliefField(', 'fn wrongField('),
    s => s.replace('resolutionEyeTime: vec4f', 'changedResolution: vec4f')])
    await assert.rejects(buildPrimaryReliefReplay(fixture(), { sourceTransform }));
  const candidate = await buildPrimaryReliefReplay(fixture(), { sourceTransform: applyParentERPDirectionalSource });
  assert.match(candidate.source, /fn parentERPDirectionalTrace/);
});

// Resolve from the research snapshot back to the shared repository, never import external runtime code.
const actualPath = new URL('../../../../docs/evidence/planet-regression-isolation-2026-10-30/actual-specular-tile5-frame22.airray.gz', import.meta.url);
test('available real capture reconstructs bounded primary pixels with authentic bytes', async t => {
  try { await access(actualPath); } catch { t.skip('Actual capture unavailable'); return; }
  const capture = await decodeTransportWorkload(new Uint8Array(gunzipSync(await readFile(actualPath))));
  const r = await buildPrimaryReliefReplay(capture);
  assert.equal(r.counts.active, 128 * 96);
  assert.deepEqual(r.uniforms, capture.sections.uniforms); assert.deepEqual(r.relief, capture.sections.relief);
  assert.match(r.source, /fn proCameraRay/);
  const candidate = await buildPrimaryReliefReplay(capture, { sourceTransform: applyParentERPDirectionalSource });
  assert.deepEqual(candidate.pixelIds, r.pixelIds);
});
