import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializeSinglePointReliefSource as specialize } from '../tools/candidates/single-point-relief-source.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const source = ray.createGlobalReliefWGSL();
const output = specialize(source, range);
const marker = '// singlePointReliefSource:v3-parent1-no-camera\n';
const names = ['globalReliefHeaderOk', 'globalReliefSampleHeight', 'globalReliefParentVersion',
  'globalReliefField', 'globalReliefTraceSample', 'globalReliefNormal', 'intersectGlobalReliefDistance'];
const fn = (s, n) => range(s, n).text;
const compact = s => s.replace(/\s+/g, '');

function header(text, packet) {
  const body = text.slice(text.indexOf('{') + 1, -1).replaceAll('&globalRelief', 'globalRelief')
    .replace(/\b(\d+)u\b/g, '$1');
  return new Function('globalRelief', 'globalReliefIndexOk', 'arrayLength', 'floor', 'abs', 'u32', 'f32',
    'GLOBAL_RELIEF_HDR', 'GLOBAL_RELIEF_MAX_W', 'GLOBAL_RELIEF_MAX_H', body)(packet,
    i => i >= 0 && i < packet.length, p => p.length, Math.floor, Math.abs, Math.trunc, Math.fround, 16, 4320, 2160);
}
function packet(fine, padding = 0) {
  const need = 24, d = need + (fine ? 602 * 602 : 0);
  const p = new Float32Array(d + 40 + 9 + padding);
  p.set([3, 1, 4, 2, -10, 100, 2, 0, 0, fine ? need : 0, 602, 35, 12, 0.5, 10800, d]);
  p[d] = 1; p[d + 2] = d + 40; p[d + 3] = 2;
  p[d + 11] = 3; p[d + 15] = 3; p[d + 32] = 1; p[d + 33] = 3855; p[d + 36] = 1;
  return p;
}

test('only seven pinned functions change; fine/point geometry, bindings and original root wrapper stay exact', () => {
  let restored = output.slice(marker.length);
  for (const n of names) restored = restored.replace(fn(restored, n), fn(source, n));
  assert.equal(restored, source);
  for (const n of ['globalReliefPrimaryHeight', 'globalReliefCoarseHeight', 'globalReliefFineWeight', 'globalReliefFineCoordinate',
    'globalReliefPointSample', 'globalReliefPointLocalTrace', 'globalReliefPointTraceDistance',
    'globalReliefRadialAltitude', 'intersectGlobalRelief']) assert.equal(fn(output, n), fn(source, n));
  assert.match(fn(output, 'globalReliefSampleHeight'), /return globalReliefPrimaryHeight\(lat, lon\)/);
  assert.match(fn(output, 'globalReliefParentVersion'), /return 1\.0/);
  for (const n of names.slice(1)) assert.doesNotMatch(fn(output, n), /globalRelief\[0\]|globalReliefCamera|== 4\.0|== 2\.0/);
  assert.match(fn(output, 'globalReliefField'), /height = mix\(height, sample.x, sample.y\)/);
});

test('header retains payload/size/fine checks, admits padding, rejects other schemas and descriptor poison', () => {
  const old = fn(source, names[0]), current = fn(output, names[0]);
  for (const fine of [false, true]) for (const padding of [0, 128]) {
    const p = packet(fine, padding), d = p[15];
    assert.equal(header(old, p), true); assert.equal(header(current, p), true);
    for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
      d + 2, d + 3, d + 11, d + 15, d + 32, d + 33, d + 36]) {
      for (const value of [NaN, Infinity, -Infinity, -12001, 0, 0.5, 1, 10001]) {
        const q = p.slice(); q[index] = value;
        // Equivalence within declared v3/parent1/no-camera capability.
        if (q[0] === 3) assert.equal(header(current, q), header(old, q), `${fine}:${index}:${value}`);
      }
    }
    for (const v of [0, 1, 2, 4, NaN]) { const q = p.slice(); q[0] = v; assert.equal(header(current, q), false); }
    for (const [offset, v] of [[0, 2], [0, NaN], [1, 1], [1, NaN]]) {
      const q = p.slice(); q[d + offset] = v; assert.equal(header(current, q), false);
    }
    assert.equal(header(current, p.subarray(0, d + 48)), false);
  }
  assert.match(current, /arrayLength\(&globalRelief\) < d \+ 40u \+ u32\(fw\) \* u32\(fh\)/);
  assert.doesNotMatch(current, /arrayLength\(&globalRelief\) ==/);
});

test('adaptive stencil, tangent calculation and entire solver loop retain v3 arithmetic', () => {
  const a = fn(source, 'globalReliefNormal'), b = fn(output, 'globalReliefNormal');
  assert.equal(b.slice(b.indexOf('  var east = cross(')), a.slice(a.indexOf('  var east = cross(')));
  assert.match(b, /globalReliefPointDistance\(pos\) <= 1\.0/);
  assert.match(b, /pointFrame.projection.y \/ abs\(pointFrame.grid.z\)/);
  assert.match(b, /select\(globalRelief\[3\], 10800\.0, fineWeight > 0\.0\)/);
  const old = fn(source, 'intersectGlobalReliefDistance'), current = fn(output, 'intersectGlobalReliefDistance');
  const start = '  var t = tEnter;';
  assert.equal(current.slice(current.indexOf(start)), old.slice(old.indexOf(start))
    .replace('globalRelief[0] >= 3.0 && trace.w < 0.5', 'trace.w < 0.5'));
  assert.match(current, /let stepLimit = 1024;/);
  const tangent = old.slice(old.indexOf('    let bodyRayOrigin'), old.indexOf('  let stepLimit'));
  assert.ok(compact(current).includes(compact(tangent).replace(/}$/, '')));
});

test('canonical and published BF21 trace variants preserve every non-v4 branch operation', () => {
  for (const reliefDirectionalBounds of [false, true]) {
    const graph = manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true,
      globalRelief: true, primaryWater: false, cloudTransport: false, reliefDirectionalBounds });
    const s = graph.files['specular-expand.wgsl'], changed = specialize(s, range);
    const old = fn(s, 'globalReliefTraceSample'), actual = fn(changed, 'globalReliefTraceSample');
    const first = old.indexOf('    if (globalRelief[0] == 4.0)');
    const last = old.indexOf('    if (distance > 1.0)', first);
    const expected = old.slice(0, first) + old.slice(last);
    const outerStart = expected.indexOf('  if (globalRelief[0] >= 3.0) {');
    const outerEnd = expected.lastIndexOf('  }\n  return vec4f');
    assert.equal(compact(actual), compact(expected.slice(0, outerStart)
      + expected.slice(outerStart + '  if (globalRelief[0] >= 3.0) {'.length, outerEnd)
      + expected.slice(outerEnd + 3)));
    let restored = changed.slice(marker.length);
    for (const n of names) if (s.includes(`fn ${n}(`)) restored = restored.replace(fn(restored, n), fn(s, n));
    assert.equal(restored, s);
    if (reliefDirectionalBounds) {
      assert.equal(fn(changed, 'parentERPDirectionalTrace'), fn(s, 'parentERPDirectionalTrace'));
      assert.equal(fn(changed, 'globalReliefPointLocalTrace'), fn(s, 'globalReliefPointLocalTrace'));
      assert.match(actual, /parentERPDirectionalTrace/);
    }
  }
});

test('drift, duplicates, malformed ranges, repeated application fail closed; module is browser-pure', () => {
  for (const n of names) {
    const text = fn(source, n);
    assert.throws(() => specialize(source.replace(text, text.replace('{', '{\n// drift')), range), /policy drift/);
    assert.throws(() => specialize(source + '\n' + text, range), /range drift/);
  }
  assert.throws(() => specialize(output, range), /Unmodified/);
  assert.throws(() => specialize('', range), /HeaderOk/);
  assert.throws(() => specialize(source, () => ({ start: -1, end: 2, text: '' })), /range drift/);
  assert.doesNotMatch(readFileSync(new URL('../tools/candidates/single-point-relief-source.mjs', import.meta.url), 'utf8'),
    /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});

const fallback = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga: all four transport families, dry/wet clear/cloud, canonical/published bounds', { skip: !validator }, t => {
  let count = 0;
  for (const reliefDirectionalBounds of [false, true]) for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater, cloudTransport, reliefDirectionalBounds };
    for (const build of [manifest.buildDirectTransportWGSL, manifest.buildGlassTransportWGSL,
      manifest.buildSpecularTransportWGSL, manifest.buildGlossyTransportWGSL]) {
      for (const s of Object.values(build(ray, params).files)) {
        if (!s.includes('fn globalReliefHeaderOk(')) continue;
        const input = specialize(s, range);
        const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
        assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
        count++;
      }
    }
  }
  assert.ok(count >= 16); t.diagnostic(`Actual Naga modules: ${count}`);
});
