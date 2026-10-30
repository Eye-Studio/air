import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyParentERPDirectionalSource } from '../tools/candidates/parent-erp-directional.mjs';
import { applySolarParentERPSource, applySolarParentERPGraph, SOLAR_PARENT_ERP_CANDIDATE_REVISION } from '../tools/candidates/solar-parent-erp.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange, file = 'specular-solar-lighting.wgsl';
const profiles = [false, true].flatMap(primaryWater => [false, true].map(cloudTransport => ({
  maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater, cloudTransport, reliefDirectionalBounds: false,
})));
const graph = manifest.buildSpecularTransportWGSL(ray, profiles[0]);
const source = graph.files[file], parent = applyParentERPDirectionalSource(source, range);
const candidate = applySolarParentERPGraph(graph, range), output = candidate.files[file];
const helper = range(output, 'parentERPDirectionalTrace').text;

test('all-rays source changes ONLY the pinned parent helper after the existing parent transform', () => {
  assert.equal(SOLAR_PARENT_ERP_CANDIDATE_REVISION, 'all-rays-padded-v1');
  const old = range(parent, 'parentERPDirectionalTrace'), current = range(output, 'parentERPDirectionalTrace');
  assert.equal(output.slice(0, current.start), parent.slice(0, old.start));
  assert.equal(output.slice(current.end), parent.slice(old.end));
  for (const match of parent.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)) {
    if (match[1] !== 'parentERPDirectionalTrace') assert.equal(range(output, match[1]).text, range(parent, match[1]).text, match[1]);
  }
  for (const name of ['globalReliefPointLocalTrace', 'globalReliefField', 'intersectGlobalReliefDistance']) {
    assert.equal(range(output, name).text, range(source, name).text, 'unchanged original ' + name);
  }
  assert.match(helper, /field > 0.05 && field < 1e20/);
  assert.match(helper, /if \(!\(abs\(direction.y\) < 0.999999\)\)/);
  assert.doesNotMatch(helper, /abs\(dot\(rd, direction\)\) > 0.05/);
  assert.match(helper, /let currentHeight = globalReliefRadialAltitude\(pos\);/);
  assert.match(helper, /abs\(currentHeight\) < 1e20 && currentHeight >= globalRelief\[4\] - 4.0\s*&& currentHeight <= globalRelief\[5\] \+ 4.0/);
  assert.match(helper, /let radius = \(uGravityBodyRadius\(\) \+ globalRelief\[4\] - 4.0\) \* 0.999;/);
  assert.match(helper, /let outer = \(uGravityBodyRadius\(\) \+ globalRelief\[5\] \+ 4.0\) \* 1.001;/);
  assert.match(helper, /let reach = min\(pointDistance, localReach\)/);
  assert.match(helper, /bound \* rdLen < rate/);
  assert.ok(helper.indexOf('currentHeight <=') < helper.indexOf('globalReliefPointVector(at)'));
  assert.equal(applySolarParentERPSource(source, range), output);
});

test('graph transform touches only SpecularSolarLighting in all dry/full clear/cloud profiles; manifest/other stages preserve identity', () => {
  for (const params of profiles) {
    const original = manifest.buildSpecularTransportWGSL(ray, params), before = JSON.stringify(original);
    const frozen = Object.freeze({ ...original, files: Object.freeze({ ...original.files }) });
    const result = applySolarParentERPGraph(frozen, range);
    assert.notEqual(result, frozen); assert.notEqual(result.files, frozen.files); assert.equal(result.manifest, frozen.manifest);
    assert.equal(Object.keys(result.files).length, 5);
    for (const name of Object.keys(original.files)) {
      if (name !== file) assert.equal(result.files[name], original.files[name], name);
      else assert.notEqual(result.files[name], original.files[name]);
    }
    assert.equal(JSON.stringify(original), before);
    assert.doesNotMatch(result.files['specular-expand.wgsl'], /fn parentERPDirectionalTrace\(/);
    assert.equal(range(result.files[file], 'globalReliefPointLocalTrace').text, range(original.files[file], 'globalReliefPointLocalTrace').text);
    assert.deepEqual([...result.files[file].matchAll(/@group\([^\n]+/g)].map(m => m[0]), [...original.files[file].matchAll(/@group\([^\n]+/g)].map(m => m[0]));
  }
});

test('source drift, invalid ranges/capability graph and repeated application fail closed', () => {
  for (const name of ['globalReliefTraceSample', 'globalReliefFineCoordinate', 'globalReliefRadialAltitude', 'globalReliefPointVector', 'intersectGlobalReliefDistance']) {
    const old = range(source, name).text;
    assert.throws(() => applySolarParentERPSource(source.replace(old, old.replace('{', '{\n // drift')), range), /dependency drift/);
  }
  assert.throws(() => applySolarParentERPSource(source.replace('const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;', 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.4;'), range), /constant drift/);
  assert.throws(() => applySolarParentERPSource(output, range), /Unmodified/);
  assert.throws(() => applySolarParentERPSource(parent, range), /Unmodified/);
  assert.throws(() => applySolarParentERPSource(source), /functionRange/);
  assert.throws(() => applySolarParentERPSource(source, (text, name) => name === 'parentERPDirectionalTrace'
    ? { start: -1, end: 0, text: '' } : range(text, name)), /helper range drift/);
  for (const wrong of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applySolarParentERPGraph(wrong, range), /SpecularSolarLighting/);
  }
  const code = readFileSync(new URL('../tools/candidates/solar-parent-erp.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /node:|\bprocess\b|\bBuffer\b|\bfetch\(/);
  assert.match(code, /NOT portable enclosure/);
});

test('emitted current-height scalar guard includes both padded start endpoints and rejects outside/nonfinite starts', () => {
  const match = helper.match(/if \(!\((abs\(currentHeight\)[\s\S]*?)\)\) \{ return invalid; \}/);
  assert.ok(match);
  const guard = new Function('currentHeight', 'globalRelief', 'abs', 'return (' + match[1] + ');');
  const packet = [3, 1, 2160, 1080, -10082.0205078125, 6258.6552734375];
  const lo = packet[4] - 4, hi = packet[5] + 4;
  for (const h of [lo, hi, 350, -50]) assert.equal(guard(h, packet, Math.abs), true);
  for (const h of [lo - .001, hi + .001, NaN, Infinity, -Infinity]) assert.equal(guard(h, packet, Math.abs), false);
});

const SCALE = 60 * 180 / Math.PI, K = 1.5 / SCALE;
const add = (a, b) => a.map((x, i) => x + b[i]);
const mul = (a, s) => a.map(x => x * s);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const norm = a => Math.hypot(...a);
const unit = a => mul(a, 1 / norm(a));
function envelope(R, minH, maxH) {
  const A = R + minH - 4, B = R + maxH + 4, inner = A * .999, outer = B * 1.001;
  return { A, B, inner, outer, reach: inner * Math.sin(K) - 2 };
}

test('independent full-reach geometric enclosure: arbitrary signed/nonunit rays over the entire guarded start-height interval', () => {
  const models = [[12001, -1000, 2000], [1737400, -12000, 10000], [6371000, -10082.0205078125, 6258.6552734375],
    [6371000, 0, 0], [6371000, 9999, 10000], [1e9, -12000, 10000]];
  let seed = 0x414952, segments = 0, positions = 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (const model of models) {
    const e = envelope(...model); assert.ok(e.inner > 0 && e.reach > 1);
    // Triangle-inequality enclosure covers the continuum, not just samples.
    assert.ok(e.A - e.reach > e.inner); assert.ok(e.B + e.reach < e.outer);
    for (const fraction of [0, 1, .001, .5, .999]) for (const radialDirection of [[1, 0, 0], [0, 1, 0], [-.4, -.8, .3], [.1, -.2, -.97]]) {
      const radial = unit(radialDirection), r0 = e.A + (e.B - e.A) * fraction, start = mul(radial, r0);
      const directions = [radial, mul(radial, -1), [0, -1, 0], [-1, -.3, .4], [.5, .1, -.8],
        ...Array.from({ length: 5 }, () => [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1])];
      for (let i = 0; i < directions.length; i++) {
        const magnitude = [.001, .1, 1, 2.7, 1000][i % 5], rd = mul(unit(directions[i]), magnitude);
        const endT = e.reach / norm(rd);
        // Exact quadratic minimum radius on the whole forward ray segment;
        // norm is convex, so its maximum is attained at an endpoint.
        const minT = Math.min(endT, Math.max(0, -dot(start, rd) / dot(rd, rd)));
        const minimum = norm(add(start, mul(rd, minT)));
        const maximum = Math.max(norm(start), norm(add(start, mul(rd, endT))));
        assert.ok(minimum > e.inner && maximum < e.outer);
        for (let sample = 0; sample <= 16; sample++) {
          const r = norm(add(start, mul(rd, endT * sample / 16)));
          assert.ok(r > e.inner && r < e.outer); positions++;
        }
        segments++;
      }
    }
  }
  assert.equal(segments, 1200); assert.equal(positions, 20400);
});

test('inner/outer failing controls detect reuse of old narrow padding for unrestricted radial rays', () => {
  const e = envelope(6371000, -10082.0205078125, 6258.6552734375);
  const inwardEnd = e.A - e.reach, outwardEnd = e.B + e.reach;
  assert.ok(inwardEnd > e.inner && outwardEnd < e.outer);
  assert.ok(inwardEnd < e.A * .9999, 'inward radial control must escape the old inner envelope');
  assert.ok(outwardEnd > e.B * 1.0001, 'outward radial control must escape the old outer envelope');
  assert.ok(K < .001 && K > .0001);
  assert.ok(envelope(12001, -12000, 10000).inner <= 0, 'nonpositive inner radii retain shader fallback');
});

test('actual atmosphere source can use the source API without altering its field/solver or point blend', () => {
  const source = manifest.buildRayPassWGSL(ray, 'atmosphere', profiles[0]);
  const output = applySolarParentERPSource(source, range);
  for (const name of ['globalReliefField', 'intersectGlobalReliefDistance', 'globalReliefPointLocalTrace']) {
    assert.equal(range(output, name).text, range(source, name).text);
  }
  assert.match(output, /fn parentERPDirectionalTrace\(/);
});

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates all five graph stages and atmosphere source across four wet/cloud profiles', { skip: !validator }, () => {
  for (const params of profiles) {
    const candidate = applySolarParentERPGraph(manifest.buildSpecularTransportWGSL(ray, params), range);
    const sources = [...Object.entries(candidate.files), ['atmosphere.wgsl', applySolarParentERPSource(manifest.buildRayPassWGSL(ray, 'atmosphere', params), range)]];
    for (const [name, input] of sources) {
      const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(validation.error); assert.equal(validation.status, 0, name + '\n' + validation.stdout + validation.stderr);
    }
  }
});
