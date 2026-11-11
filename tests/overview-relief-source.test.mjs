import test from 'node:test';
import {restoreActorLocalDomain} from './helpers/actor-local-domain-history.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializeOverviewReliefSource } from '../tools/candidates/overview-relief-source.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const source = ray.createGlobalReliefWGSL();
const output = specializeOverviewReliefSource(source, range);
const names = ['globalReliefHeaderOk', 'globalReliefSampleHeight', 'globalReliefField',
  'globalReliefTraceSample', 'globalReliefNormal', 'intersectGlobalReliefDistance'];
const marker = '// overviewReliefSource:overview-v1-no-fine-no-point\n';

test('only six pinned functions change; unrelated source, layouts, coarse poles/wrap and radial math are exact', () => {
  let restored = output.slice(marker.length);
  for (const name of names) restored = restored.replace(range(restored, name).text, range(source, name).text);
  assert.equal(restored, source);
  for (const name of ['globalReliefCoarseHeight', 'globalReliefTexel', 'globalReliefWrapX',
    'globalReliefRadialAltitude', 'globalReliefDirection', 'globalReliefLatLon', 'intersectGlobalRelief']) {
    assert.equal(range(output, name).text, range(source, name).text);
  }
  for (const name of names.slice(1)) assert.doesNotMatch(range(output, name).text, /globalReliefPoint|globalReliefFine|globalReliefCamera|globalRelief\[0\]/);
  assert.match(range(output, 'globalReliefHeaderOk').text, /version != 1\.0/);
  assert.match(range(output, 'globalReliefHeaderOk').text, /globalRelief\[9\] == 0\.0 && globalRelief\[15\] == 0\.0/);
  assert.doesNotMatch(range(output, 'globalReliefHeaderOk').text, /parentVersion|cameraPointer|602|3855/);
});

test('v1 normal stencil and solver tail retain all original arithmetic, comparisons, retries and budgets', () => {
  const oldNormal = range(source, 'globalReliefNormal').text, newNormal = range(output, 'globalReliefNormal').text;
  assert.equal(newNormal.slice(newNormal.indexOf('  var east = cross(')), oldNormal.slice(oldNormal.indexOf('  var east = cross(')));
  assert.match(newNormal, /let gridHeight = globalRelief\[3\];\n  let cellAng = 3\.14159265 \/ max\(gridHeight, 2\.0\);\n  var eps = max\(R \* cellAng, 1\.0\)/);
  const oldDistance = range(source, 'intersectGlobalReliefDistance').text;
  const newDistance = range(output, 'intersectGlobalReliefDistance').text;
  const directional = '    if (globalRelief[0] >= 3.0 && trace.w < 0.5) {\n'
    + '      rate = min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);\n    }\n';
  assert.equal(newDistance.slice(newDistance.indexOf('  var t = tEnter;')),
    oldDistance.slice(oldDistance.indexOf('  var t = tEnter;')).replace(directional, ''));
  assert.equal(newDistance.slice(0, newDistance.indexOf('  var tangentSpeed = 0.0;')),
    oldDistance.slice(0, oldDistance.indexOf('  var tangentSpeed = 0.0;')));
  assert.match(newDistance, /let stepLimit = GLOBAL_RELIEF_MAX_STEPS/);
  assert.match(newDistance, /var rate = trace.y \* rdLen/);
  assert.equal(range(output, 'globalReliefTraceSample').text.split('return ')[1],
    range(source, 'globalReliefTraceSample').text.slice(range(source, 'globalReliefTraceSample').text.lastIndexOf('return ') + 7));
});

function header(text, packet) {
  const body = text.slice(text.indexOf('{') + 1, -1).replaceAll('&globalRelief', 'globalRelief')
    .replace(/\b(\d+)u\b/g, '$1');
  return new Function('globalRelief', 'globalReliefIndexOk', 'arrayLength', 'floor', 'abs', 'u32', 'f32',
    'GLOBAL_RELIEF_HDR', 'GLOBAL_RELIEF_MAX_W', 'GLOBAL_RELIEF_MAX_H', body)(packet,
    i => i >= 0 && i < packet.length, p => p.length, Math.floor, Math.abs, Math.trunc, Math.fround, 16, 4320, 2160);
}
test('header retains canonical overview checks and explicitly rejects incompatible schema capabilities', () => {
  const old = range(source, 'globalReliefHeaderOk').text, current = range(output, 'globalReliefHeaderOk').text;
  const packet = new Float32Array(20); packet.set([1, 1, 2, 2, -10, 100, 2, 0, 0]);
  assert.equal(header(old, packet), true); assert.equal(header(current, packet), true);
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8]) for (const value of [NaN, Infinity, -Infinity, -12001, 10001, 0, 0.5, 1, 2, 4321]) {
    const p = packet.slice(); p[index] = value;
    // Compare only the declared schema-v1 capability domain.
    if (p[0] === 1) assert.equal(header(current, p), header(old, p), `${index}:${value}`);
  }
  for (const index of [9, 15]) for (const value of [1, 20, NaN, Infinity]) {
    const p = packet.slice(); p[index] = value; assert.equal(header(current, p), false);
  }
  for (const version of [0, 2, 3, 4]) { const p = packet.slice(); p[0] = version; assert.equal(header(current, p), false); }
  assert.equal(header(current, packet.subarray(0, 19)), false);
});

test('strict drift/double-apply/range rejection and already-pruned optional functions', () => {
  for (const name of [...names, 'globalReliefCoarseHeight', 'globalReliefRadialAltitude']) {
    const text = range(source, name).text;
    assert.throws(() => specializeOverviewReliefSource(source.replace(text, text.replace('{', '{\n// drift')), range), /policy drift/);
  }
  assert.throws(() => specializeOverviewReliefSource(output, range), /Unmodified/);
  assert.throws(() => specializeOverviewReliefSource('', range), /HeaderOk/);
  assert.throws(() => specializeOverviewReliefSource(source, () => ({ start: -1, end: 0, text: '' })), /range drift/);
  assert.throws(() => specializeOverviewReliefSource(source + '\n' + range(source, names[0]).text, range));
  const minimal = range(source, 'globalReliefHeaderOk').text;
  assert.equal(specializeOverviewReliefSource(minimal, range).slice(marker.length), range(output, 'globalReliefHeaderOk').text);
  const module = readFileSync(new URL('../shaders/webgpu/overview-relief-source.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});

test('published directional-bound variant has its own strict trace pin and identical v1 residual', () => {
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
  const graph = manifest.buildSpecularTransportWGSL(ray, params);
  const published = graph.files['specular-expand.wgsl'];
  const trace = range(published, 'globalReliefTraceSample').text;
  assert.notEqual(trace, range(source, 'globalReliefTraceSample').text);
  let hash = 2166136261;
  for (const c of restoreActorLocalDomain(trace)) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  assert.equal(hash, 0xbf21c50d);
  assert.match(trace, /^fn globalReliefTraceSample[^\n]*\n  if \(globalRelief\[0\] >= 3\.0\) \{/);
  const residual = '  return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);\n}';
  assert.ok(trace.endsWith(residual));
  const changed = specializeOverviewReliefSource(published, range);
  assert.equal(range(changed, 'globalReliefTraceSample').text, range(output, 'globalReliefTraceSample').text);
  assert.equal(range(changed, 'intersectGlobalReliefDistance').text, range(output, 'intersectGlobalReliefDistance').text);
  assert.equal(range(changed, 'globalReliefNormal').text, range(output, 'globalReliefNormal').text);
  let restored = changed.slice(marker.length);
  for (const name of names) {
    if (published.includes(`fn ${name}(`)) restored = restored.replace(range(restored, name).text, range(published, name).text);
  }
  assert.equal(restored, published);
  for (const name of ['parentERPDirectionalTrace', 'globalReliefPointLocalTrace']) {
    assert.equal(range(changed, name).text, range(published, name).text);
  }
  for (const mutation of [trace.replace('distance > 1.0', 'distance >= 1.0'), trace.replace('1e30, 0.0', '1e29, 0.0')]) {
    assert.throws(() => specializeOverviewReliefSource(published.replace(trace, mutation), range), /policy drift/);
  }
  assert.throws(() => specializeOverviewReliefSource(changed, range), /Unmodified/);
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates applicable selected Direct/Glass/Specular and atmosphere profile sources', { skip: !validator }, t => {
  let compiled = 0;
  for (const reliefDirectionalBounds of [false, true]) for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater, cloudTransport, reliefDirectionalBounds };
    const sources = [];
    for (const build of [manifest.buildDirectTransportWGSL, manifest.buildGlassTransportWGSL, manifest.buildSpecularTransportWGSL]) {
      sources.push(...Object.values(build(ray, params).files));
    }
    sources.push(manifest.buildRayPassWGSL(ray, 'atmosphere', params));
    for (const source of sources) {
      if (!source.includes('fn globalReliefHeaderOk(')) continue;
      const input = specializeOverviewReliefSource(source, range);
      const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(validation.error);
      assert.equal(validation.status, 0, validation.stdout + validation.stderr);
      compiled++;
    }
  }
  assert.ok(compiled >= 16);
  t.diagnostic(`Actual Naga modules validated: ${compiled}`);
});
