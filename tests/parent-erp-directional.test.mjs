import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildActualReliefReplay } from '../tools/candidates/actual-relief-replay.mjs';
import { applyParentERPDirectionalGraph, applyParentERPDirectionalSource } from '../tools/candidates/parent-erp-directional.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const source = graph.files['specular-expand.wgsl'];
const candidate = applyParentERPDirectionalGraph(graph, range);
const output = candidate.files['specular-expand.wgsl'];
const helper = range(output, 'parentERPDirectionalTrace').text;

test('pure graph transform changes only SpecularExpand and its parent-only TraceSample branch', () => {
  const before = JSON.stringify(graph);
  assert.notEqual(candidate, graph); assert.notEqual(candidate.files, graph.files);
  assert.equal(candidate.manifest, graph.manifest);
  assert.deepEqual(Object.keys(candidate.files), Object.keys(graph.files));
  for (const [file, text] of Object.entries(graph.files)) {
    if (file !== 'specular-expand.wgsl') assert.equal(candidate.files[file], text);
  }
  for (const match of source.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)) {
    if (match[1] !== 'globalReliefTraceSample') {
      assert.equal(range(output, match[1]).text, range(source, match[1]).text, match[1]);
    }
  }
  const oldTrace = range(source, 'globalReliefTraceSample'), newTrace = range(output, 'globalReliefTraceSample');
  const marker = '      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),';
  const start = oldTrace.text.indexOf(marker), end = oldTrace.text.indexOf('\n    }', start);
  const newStart = newTrace.text.indexOf('      let parentField =');
  const newEnd = newTrace.text.indexOf('\n    }', newStart);
  assert.equal(newTrace.text.slice(0, newStart), oldTrace.text.slice(0, start));
  assert.equal(newTrace.text.slice(newEnd), oldTrace.text.slice(end), 'point blend/directional/fallback branches remain exact');
  assert.equal(output.slice(0, oldTrace.start), source.slice(0, oldTrace.start));
  assert.equal(output.slice(newTrace.end), source.slice(oldTrace.end));
  assert.deepEqual([...output.matchAll(/@group\([^\n]+/g)].map(m => m[0]), [...source.matchAll(/@group\([^\n]+/g)].map(m => m[0]));
  assert.match(newTrace.text, /let parentField = globalReliefRadialAltitude\(pos\) - globalReliefSampleHeight\(ll.x, ll.y\);/);
  assert.match(newTrace.text, /return vec4f\(parentField, parentBound, distance, 0.0\)/);
  assert.match(newTrace.text, /min\(distance, localERP.y\), 1.0/);
  assert.equal(JSON.stringify(graph), before);
  assert.equal(applyParentERPDirectionalSource(source, range), output);
});

test('strict pins reject dependency/solver drift, collisions, double application and invalid graph/range inputs', () => {
  for (const name of ['globalReliefFineCoordinate', 'globalReliefFineWeight', 'globalReliefPrimaryHeight',
    'globalReliefSampleHeight', 'globalReliefParentVersion', 'globalReliefDirection', 'globalReliefLatLon',
    'globalReliefRadialAltitude', 'globalReliefIntervalProduct', 'globalReliefPointVector', 'globalReliefPointTraceDistance',
    'globalReliefTraceSample', 'intersectGlobalReliefDistance']) {
    const old = range(source, name).text;
    assert.throws(() => applyParentERPDirectionalSource(source.replace(old, old.replace('{', '{\n // drift')), range), /dependency drift/);
  }
  assert.throws(() => applyParentERPDirectionalSource(source.replace('i32 = 192;', 'i32 = 191;'), range), /constant drift/);
  assert.throws(() => applyParentERPDirectionalSource(output, range), /Unmodified/);
  assert.throws(() => applyParentERPDirectionalSource(source + '\nfn parentERPCollision() {}', range), /Unmodified/);
  assert.throws(() => applyParentERPDirectionalSource(source, () => ({ start: -1, end: 0, text: '' })), /range drift/);
  for (const wrong of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyParentERPDirectionalGraph(wrong, range), /SpecularExpand/);
  }
  const module = readFileSync(new URL('../tools/candidates/parent-erp-directional.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
  assert.match(module, /NOT a portable WGSL\/f32 certificate/);
});

test('runtime guards constrain the full weight-one rectangle and gate before sixteen node loads', () => {
  assert.match(helper, /globalRelief\[0\] != 3.0 \|\| globalReliefParentVersion\(\) != 1.0/);
  assert.match(helper, /globalReliefFineCoordinate\(ll.x, ll.y\) \* 60.0 \+ vec2f\(0.5\)/);
  assert.match(helper, /any\(lower < vec2f\(30.5\)\) \|\| any\(upper > vec2f\(570.5\)\)/);
  assert.match(helper, /602u \* 602u > arrayLength\(&globalRelief\) - data/);
  assert.match(helper, /let reach = min\(pointDistance, localReach\)/);
  assert.match(helper, /let safeDistance = abs\(field\) \/ rate \* rdLen/);
  assert.ok(helper.indexOf('reach > safeDistance') < helper.indexOf('globalReliefPointVector(at)'));
  assert.match(helper, /for \(var y = 0u; y < 4u; y\+\+\)/);
  assert.match(helper, /\(first.y \+ y\) \* 602u \+ first.x/);
  assert.match(helper, /dy.yx \* \(-cellsPerRadian\)/);
  assert.match(helper, /\* 1.001 \+ 0.0001 \* rdLen/);
  assert.match(helper, /bound \* rdLen < rate/);
  assert.match(helper, /field > 0.05 && field < 1e20/);
  assert.match(helper, /abs\(dot\(rd, direction\)\) > 0.05 \* rdLen/);
  assert.ok(helper.indexOf('abs(dot(rd, direction))') < helper.indexOf('globalReliefFineCoordinate'));
  assert.equal((helper.match(/let direction = globalReliefDirection/g) || []).length, 1);
  assert.doesNotMatch(helper, /signed|monotonic|retryConservative|tNext|return vec[234]f\([^;]*,[ ]*[23]\.0\)/);
});

const scale = 60 * 180 / Math.PI, R = 6371000;
const add = (a, b) => a.map((x, i) => x + b[i]);
const mul = (a, s) => a.map(x => x * s);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const normalize = a => mul(a, 1 / Math.hypot(...a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const basis = n => { const e = normalize(cross([0, 1, 0], n)); return [e, cross(n, e)]; };
const intervalProduct = (a, b) => { const p = a.flatMap(x => b.map(y => x * y)); return [Math.min(...p), Math.max(...p)]; };
const domain = c => {
  const lower = c.map(x => Math.floor(x) - 1), upper = lower.map(x => x + 3);
  return lower.every(x => x >= 30.5) && upper.every(x => x <= 570.5) ? { lower, upper } : null;
};
const coordinate = (lat, lon, north, west) => [((((lon - west) % 360) + 360) % 360) * 60 + .5, (north - lat) * 60 + .5];

test('independent domain oracle rejects partial core rectangles and preserves ERP wrapping/half-cell alignment', () => {
  for (const x of [30.5, 31, 31.999999, 569, 570.5, NaN, Infinity]) assert.equal(domain([x, 300]), null);
  for (const x of [32, 32.000001, 300.5, 568.999999]) {
    const d = domain([x, 300]); assert.ok(d);
    for (const edge of [...d.lower, ...d.upper]) assert.ok((edge - .5) / 60 >= .5 && (edge - .5) / 60 <= 9.5);
  }
  assert.deepEqual(coordinate(24, -179, 30, 175), coordinate(24, 181, 30, 175));
  assert.deepEqual(coordinate(24, -179, 30, 175), [360.5, 360.5]);
  assert.equal(domain(coordinate(24, 175, 30, 175)), null);
  assert.equal(domain(coordinate(84.5, 0, 85, -5)), null);
});

// CPU real-arithmetic model of the emitted interval construction. This is NOT
// f32/WGSL validation: compare it with independent bilinear node gradients at
// actual displaced spherical positions, including south-positive ERP Y.
function localModel(nodes, cell, latitude, direction, rd) {
  const { lower, upper } = domain(cell), span = [3 / scale, 3 / scale], len = Math.hypot(...rd);
  const radius = (R - 10082.0205078125 - 4) * .9999, outer = (R + 6258.6552734375 + 4) * 1.0001;
  const cmin = Math.max(.000001, Math.cos(Math.abs(latitude) + span[1]) - .00001);
  const cmax = Math.min(1, Math.cos(Math.max(0, Math.abs(latitude) - span[1])) + .00001);
  const edges = cell.map((x, i) => Math.min(x - lower[i], upper[i] - x) / scale);
  const reach = radius * Math.min(Math.sin(edges[1]), cmin * Math.sin(edges[0])) - 2;
  const [east, north] = basis(direction);
  const dx = [], dy = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    if (x < 3) dx.push(nodes[y * 4 + x + 1] - nodes[y * 4 + x]);
    if (y < 3) dy.push(nodes[(y + 1) * 4 + x] - nodes[y * 4 + x]);
  }
  const es = intervalProduct([dot(rd, east) - span[0] * len, dot(rd, east) + span[0] * len], [1 / (outer * cmax), 1 / (radius * cmin)]);
  const ns = intervalProduct([dot(rd, north) - (span[0] + span[1]) * len, dot(rd, north) + (span[0] + span[1]) * len], [1 / outer, 1 / radius]);
  const longitude = intervalProduct([Math.min(...dx) * scale, Math.max(...dx) * scale], es);
  const latitudeRate = intervalProduct([-Math.max(...dy) * scale, -Math.min(...dy) * scale], ns);
  const radial = [dot(rd, direction) - (span[0] + span[1]) * len, dot(rd, direction) + (span[0] + span[1]) * len];
  const derivative = [radial[0] - longitude[1] - latitudeRate[1], radial[1] - longitude[0] - latitudeRate[0]];
  return { lower, upper, reach, rate: Math.max(...derivative.map(Math.abs)) * 1.001 + .0001 * len };
}

test('bounded continuous CPU gradient oracle encloses flat/plane/steep/alternating/ridge fields, latitude and nonunit-ray variations', () => {
  const fields = [(x, y) => 340, (x, y) => 340 + .1 * x + .2 * y, (x, y) => 340 + 800 * x - 900 * y,
    (x, y) => 350 + 100 * (-1) ** (x + y), (x, y) => 350 + (x === 1 ? 200 : 0)];
  let comparisons = 0, flatTangentRate;
  for (const [northEdge, cellY] of [[85, 60.7], [30, 360.7], [5, 300.7], [-70, 360.7]]) {
    const cell = [300.3, cellY], west = -5;
    const lat = (northEdge - (cell[1] - .5) / 60) * Math.PI / 180;
    const lon = (west + (cell[0] - .5) / 60) * Math.PI / 180;
    const direction = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
    const origin = mul(direction, R + 350), [east, north] = basis(direction);
    for (const field of fields) {
      const nodes = Float32Array.from({ length: 16 }, (_, i) => field(i % 4, Math.floor(i / 4)));
      for (const coefficients of [[1, 0, 0], [0, 1, 0], [0, -2.7, .001], [.4, .7, .3], [0, 0, 2]]) {
        const rd = add(add(mul(east, coefficients[0]), mul(north, coefficients[1])), mul(direction, coefficients[2]));
        const model = localModel(nodes, cell, lat, direction, rd);
        assert.ok(model.reach > 1);
        if (northEdge === 5 && field === fields[0] && coefficients[0] === 1) flatTangentRate = model.rate;
        for (let sample = -8; sample <= 8; sample++) {
          const pos = add(origin, mul(rd, model.reach / Math.hypot(...rd) * sample / 10));
          const radius = Math.hypot(...pos), n = normalize(pos), [e, nn] = basis(n);
          const latitude = Math.asin(n[1]), longitude = Math.atan2(n[0], n[2]);
          const c = coordinate(latitude * 180 / Math.PI, longitude * 180 / Math.PI, northEdge, west);
          const x = c[0] - model.lower[0], y = c[1] - model.lower[1];
          assert.ok(x > 0 && x < 3 && y > 0 && y < 3);
          const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
          const a = nodes[iy * 4 + ix], b = nodes[iy * 4 + ix + 1];
          const c0 = nodes[(iy + 1) * 4 + ix], d = nodes[(iy + 1) * 4 + ix + 1];
          const dhx = (b - a) * (1 - fy) + (d - c0) * fy;
          const dhy = (c0 - a) * (1 - fx) + (d - b) * fx;
          const exact = dot(rd, n) - dhx * scale * dot(rd, e) / (radius * Math.cos(latitude)) + dhy * scale * dot(rd, nn) / radius;
          assert.ok(Math.abs(exact) <= model.rate * (1 + 1e-10), `${exact} outside ${model.rate}`);
          comparisons++;
        }
      }
    }
  }
  assert.equal(comparisons, 1700); assert.ok(flatTangentRate < .01, 'continuous flat tangent model can be tighter, not a GPU/performance claim');
});

async function replayFixture() {
  const scratch = new Uint8Array(384), tile = new Uint8Array(new Uint32Array([3, 4, 1, 1]).buffer), view = new DataView(scratch.buffer);
  const offset = (type, key) => graph.manifest.layouts[type].members.find(m => m.name === key).offset;
  const base = offset('SpecularCompactPixel', 'base');
  view.setFloat32(offset('SpecularCompactPixel', 'isSpecular'), 1, true);
  view.setFloat32(base + offset('SpecularStageBase', 'applyReflection'), 1, true);
  view.setFloat32(base + offset('SpecularStageBase', 'reflDir') + 4, -1, true);
  return buildActualReliefReplay({ metadata: { manifest: graph.manifest }, sections: { scratch, tile,
    uniforms: new Uint8Array(496), relief: new Uint8Array(64), expand: new TextEncoder().encode(source) } });
}

test('standalone untraced actual replay retains instrumentation, exact rays/inputs and canonical solver', async () => {
  const replay = await replayFixture(), before = JSON.stringify(replay);
  const transformed = applyParentERPDirectionalSource(replay.source, range);
  assert.match(transformed, /capturedReliefQueries\+\+/);
  assert.equal(range(transformed, 'intersectGlobalReliefDistance').text, range(replay.source, 'intersectGlobalReliefDistance').text);
  assert.equal(JSON.stringify(replay), before);
  assert.equal((transformed.match(/@compute/g) || []).length, 1);
});

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates full/dry clear/cloud transformed Expand plus standalone actual-replay source', { skip: !validator }, async () => {
  const inputs = [];
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    inputs.push(applyParentERPDirectionalGraph(manifest.buildSpecularTransportWGSL(ray,
      { ...params, primaryWater, cloudTransport }), range).files['specular-expand.wgsl']);
  }
  inputs.push(applyParentERPDirectionalSource((await replayFixture()).source, range));
  for (const input of inputs) {
    const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(validation.error); assert.equal(validation.status, 0, validation.stdout + validation.stderr);
  }
});
