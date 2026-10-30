import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { applyPointCoreShortCircuitGraph } from '../tools/candidates/point-core-short-circuit.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const snapshot = JSON.stringify(graph);
const candidate = applyPointCoreShortCircuitGraph(graph, builder.functionRange);
const source = graph.files['specular-expand.wgsl'];
const transformed = candidate.files['specular-expand.wgsl'];
const fn = (s, name) => builder.functionRange(s, name).text;
const pureSource = readFileSync(new URL('../tools/candidates/point-core-short-circuit.mjs', import.meta.url), 'utf8');

test('pure candidate preserves every graph field/module except the one canonical Expand function', () => {
  assert.equal(JSON.stringify(graph), snapshot);
  assert.equal(candidate.manifest, graph.manifest);
  assert.deepEqual(Object.keys(candidate.files), Object.keys(graph.files));
  for (const [file, contents] of Object.entries(graph.files)) {
    if (file !== 'specular-expand.wgsl') assert.equal(candidate.files[file], contents);
  }
  assert.equal(transformed.replace(fn(transformed, 'globalReliefField'), fn(source, 'globalReliefField')), source);
  assert.deepEqual(applyPointCoreShortCircuitGraph(graph).files, candidate.files);
  assert.equal((fn(transformed, 'globalReliefField').match(/globalReliefPointSample\(pos\)/g) || []).length, 1);
  assert.doesNotMatch(pureSource, /\bimport\b|\bfetch\s*\(|\bwindow\b|\bdocument\b/);
});

test('all field/support/header pins reject drift, duplicate application and missing global domain', () => {
  assert.throws(() => applyPointCoreShortCircuitGraph(candidate), /unmodified/);
  assert.throws(() => applyPointCoreShortCircuitGraph({ files: {} }), /unmodified/);
  const noGlobal = manifest.buildSpecularTransportWGSL(ray, { ...params, globalRelief: false });
  assert.throws(() => applyPointCoreShortCircuitGraph(noGlobal));
  for (const name of ['globalReliefField', 'pointHeightSample', 'pointHeightCoordinate',
    'globalReliefPointSampleAt', 'globalReliefPointSample', 'globalReliefPointFrame',
    'globalReliefPointActorMask', 'globalReliefHeaderOk']) {
    const original = fn(source, name);
    assert.throws(() => applyPointCoreShortCircuitGraph({ ...graph, files: { ...graph.files,
      'specular-expand.wgsl': source.replace(original, original.replace('{', '{\n// drift')) } }), /drift/);
  }
});

const weightedMix = (a, b, t) => a * (1 - t) + b * t;
function evaluate(s, { version, parent = 100, actor = 250, weight = 1,
  camera = 400, cameraWeight = .75, mask = 0, altitude = 1000, mix = weightedMix }) {
  const calls = { direction: 0, latLon: 0, parent: 0, actor: 0, camera: 0, mask: 0, altitude: 0 };
  const packet = new Array(100).fill(0); packet[0] = version; packet[15] = 20; packet[57] = 60;
  const env = { globalRelief: packet, mix, u32: Math.trunc, vec2f: n => ({ x: n, y: n }),
    globalReliefDirection: p => { calls.direction++; return p; },
    globalReliefLatLon: () => { calls.latLon++; return { x: 1, y: 2 }; },
    globalReliefSampleHeight: () => { calls.parent++; return parent; },
    globalReliefPointSample: () => { calls.actor++; return { x: actor, y: weight }; },
    globalReliefPointSampleAt: (d, p) => { assert.equal(d, 60); calls.camera++; return { x: camera, y: cameraWeight }; },
    globalReliefPointActorMask: () => { calls.mask++; return mask; },
    globalReliefRadialAltitude: () => { calls.altitude++; return altitude; } };
  const text = fn(s, 'globalReliefField');
  const body = text.slice(text.indexOf('{')).replace(/\b(\d+)u\b/g, '$1');
  const value = new Function('env', 'pos', `with(env) ${body}`)(env, 0);
  return { value, calls };
}

test('generated field: v1/v2, v3 core/blend/outside and v4 overlap/camera/seam keep finite equations', () => {
  const cases = [
    { version: 1 }, { version: 2 },
    { version: 3, weight: 1 }, { version: 3, weight: .5 }, { version: 3, weight: 0 },
    { version: 4, weight: 1, mask: 0, cameraWeight: 0 },
    { version: 4, weight: 1, mask: 0, cameraWeight: 1 }, // protected overlapping camera core
    { version: 4, weight: .5, mask: 0, cameraWeight: .5 },
    { version: 4, weight: 0, mask: .5, cameraWeight: 1 }, // moat/camera region
    { version: 4, weight: 0, mask: 1, cameraWeight: 1 },
    { version: 4, weight: 0, mask: 0, cameraWeight: .5 }, // exact footprint seam
    { version: 4, weight: 1 - 2 ** -24, mask: 0 }, // no epsilon admission
    { version: 5, weight: 1 }, // inadmissible version never gets fast return
  ];
  for (const fixture of cases) {
    const old = evaluate(source, fixture), actual = evaluate(transformed, fixture);
    assert.equal(actual.value, old.value);
    const core = [3, 4].includes(fixture.version) && fixture.weight === 1;
    assert.equal(actual.calls.parent, core ? 0 : 1);
    assert.equal(actual.calls.latLon, core ? 0 : 1);
    assert.equal(actual.calls.direction, core ? 0 : 1);
    assert.equal(actual.calls.actor, fixture.version >= 3 ? 1 : 0);
    assert.equal(actual.calls.camera, fixture.version === 4 && !core ? 1 : 0);
    assert.equal(actual.calls.mask, fixture.version === 4 && !core ? 1 : 0);
    assert.equal(actual.calls.altitude, 1);
    if (!core) assert.deepEqual(actual.calls, old.calls);
  }
});

test('source-fenced support proof: sample weight one implies v4 actor mask zero', () => {
  const sample = fn(source, 'pointHeightSample'), mask = fn(source, 'globalReliefPointActorMask');
  const reject = 'if (any(coordinate < vec2f(0.0)) || any(coordinate > last)) { return vec2f(0.0); }';
  assert.ok(sample.indexOf(reject) < sample.indexOf('let weight = smoothstep'));
  assert.match(sample, /return vec2f\(mix\(rowA, rowB, f.y\), weight.x \* weight.y\);/);
  assert.match(mask, /let coordinate = pointHeightCoordinate\(frame, pos\);/);
  assert.match(fn(source, 'globalReliefPointSampleAt'), /pointHeightCoordinate\(frame, pos\)/);
  assert.match(fn(source, 'globalReliefPointSample'), /u32\(globalRelief\[15\]\)/);
  assert.match(fn(source, 'globalReliefPointFrame'), /u32\(globalRelief\[15\]\)/);
  assert.match(fn(source, 'globalReliefHeaderOk'), /globalRelief\[d \+ 38u\] >= 1.0/);
  const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  let cores = 0, outside = 0;
  for (const size of [3, 17, 1025]) for (const blend of [1, (size - 1) / 2])
    for (const moat of [1, 16, 64]) {
      const last = size - 1;
      const coords = [-1e-6, -0, 0, .5, blend, last / 2, last - blend, last, last + 1e-6];
      for (const x of coords) for (const y of coords) {
        const supported = x >= 0 && y >= 0 && x <= last && y <= last;
        const weight = supported ? Math.fround(Math.fround(smooth(Math.min(x, last - x) / blend))
          * Math.fround(smooth(Math.min(y, last - y) / blend))) : 0;
        const dx = Math.min(Math.max(-x, x - last, 0), moat);
        const dy = Math.min(Math.max(-y, y - last, 0), moat);
        const actorMask = smooth(Math.hypot(dx, dy) / moat);
        if (!supported) { outside++; assert.equal(weight, 0); }
        if (weight === 1) { cores++; assert.ok(supported); assert.equal(actorMask, 0); }
      }
    }
  assert.ok(cores > 0 && outside > 0);
});

test('independent finite mix endpoints: numeric agreement does not imply universal signed-zero/f32 equality', () => {
  const f32 = Math.fround;
  const weightedF32 = (a, b, t) => f32(f32(f32(a) * f32(1 - t)) + f32(f32(b) * f32(t)));
  const differenceF32 = (a, b, t) => f32(f32(a) + f32(f32(f32(b) - f32(a)) * f32(t)));
  for (const a of [-12000, 0, 8192, 10000, 2 ** 100])
    for (const b of [-10000, -0, 0, f32(.0001), 1, 2 ** 90]) {
      assert.equal(weightedF32(a, b, 1) === f32(b), true);
      for (const version of [3, 4]) {
        const fixture = { version, parent: a, actor: b, mask: 0, camera: 500, altitude: 1234, mix: weightedF32 };
        assert.equal(evaluate(source, fixture).value, evaluate(transformed, fixture).value);
      }
    }
  // Both inputs and outputs are finite; endpoint cancellation is not a GPU claim.
  assert.equal(differenceF32(8192, .0001, 1), 0);
  assert.notEqual(differenceF32(8192, .0001, 1), f32(.0001));
  const signed = { version: 3, parent: 100, actor: -0, altitude: -0, mix: weightedF32 };
  assert.ok(Object.is(evaluate(source, signed).value, -0));
  assert.ok(Object.is(evaluate(transformed, signed).value, 0));
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('actual dry global Expand candidate passes Naga, not a GPU endpoint or performance gate', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR executable unavailable' : false,
}, () => {
  const result = spawnSync(validator, [], { input: transformed, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
