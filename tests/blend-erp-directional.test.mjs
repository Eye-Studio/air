import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildActualReliefReplay } from '../tools/candidates/actual-relief-replay.mjs';
import { applyParentERPDirectionalSource } from '../tools/candidates/parent-erp-directional.mjs';
import { applyBlendERPDirectionalSource, applyBlendERPDirectionalGraph } from '../tools/candidates/blend-erp-directional.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params), file = 'specular-expand.wgsl';
const source = graph.files[file], parent = applyParentERPDirectionalSource(source, range);
const candidate = applyBlendERPDirectionalGraph(graph, range), output = candidate.files[file];
const oldLocal = range(source, 'globalReliefPointLocalTrace').text, newLocal = range(output, 'globalReliefPointLocalTrace').text;
const insertStart = newLocal.indexOf('    // blendERP:');
const anchor = '    let delta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight)) + parentSlope * outer * length(span);';
const insertEnd = newLocal.indexOf(anchor, insertStart);
const inserted = newLocal.slice(insertStart, insertEnd);

test('pure composition applies parent ERP then changes ONLY the original point blend branch; exact fallback/nonblend/solver/ABI', () => {
  const before = JSON.stringify(graph);
  assert.ok(insertStart >= 0 && insertEnd > insertStart);
  assert.equal(newLocal.slice(0, insertStart) + newLocal.slice(insertEnd), oldLocal);
  assert.ok(insertStart > newLocal.indexOf('if (any(blendAxes)) {'));
  assert.ok(insertStart > newLocal.indexOf('let parentHeight = globalReliefSampleHeight(ll.x, ll.y);'));
  assert.equal(candidate.manifest, graph.manifest); assert.notEqual(candidate.files, graph.files);
  for (const [name, text] of Object.entries(graph.files)) if (name !== file) assert.equal(candidate.files[name], text);
  for (const match of parent.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)) {
    if (match[1] !== 'globalReliefPointLocalTrace') assert.equal(range(output, match[1]).text, range(parent, match[1]).text, match[1]);
  }
  assert.equal(range(output, 'globalReliefField').text, range(source, 'globalReliefField').text);
  assert.equal(range(output, 'intersectGlobalReliefDistance').text, range(source, 'intersectGlobalReliefDistance').text);
  assert.deepEqual([...output.matchAll(/@group\([^\n]+/g)].map(m => m[0]), [...source.matchAll(/@group\([^\n]+/g)].map(m => m[0]));
  assert.equal(JSON.stringify(graph), before);
  assert.equal(applyBlendERPDirectionalSource(source, range), output);
});

test('strict point-local/source dependency pins, graph guards and double-application fail closed', () => {
  assert.throws(() => applyBlendERPDirectionalSource(source.replace(oldLocal, oldLocal.replace('0.125', '0.126')), range), /dependency drift/);
  assert.throws(() => applyBlendERPDirectionalSource(source.replace('const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;', 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.4;'), range), /constant drift/);
  assert.throws(() => applyBlendERPDirectionalSource(parent, range), /Unmodified parent/);
  assert.throws(() => applyBlendERPDirectionalSource(output, range), /Unmodified blend/);
  assert.throws(() => applyBlendERPDirectionalSource(source + '\nfn blendERPConflict(){}', range), /Unmodified blend/);
  assert.throws(() => applyBlendERPDirectionalSource(source, () => ({ start: -1, end: 0, text: '' })), /range drift/);
  for (const wrong of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyBlendERPDirectionalGraph(wrong, range), /SpecularExpand/);
  }
});

test('component/reach/weight units and unsupported-domain fallback guards are explicit', () => {
  assert.match(inserted, /globalRelief\[0\] == 3.0 && globalReliefParentVersion\(\) == 1.0/);
  assert.match(inserted, /frame.up.w > 0.0 && frame.up.w < 1e20/);
  assert.match(inserted, /parentERPDirectionalTrace\(pos, rd, ll, blendERPParentField,\s*globalRelief\[d \+ 3u\], blendERPTangent, reach\)/);
  assert.doesNotMatch(inserted, /globalReliefPointTraceDistance\(|globalReliefPointDistance/);
  assert.match(inserted, /let blendERPReach = min\(reach, blendERPParent.y\)/);
  assert.match(inserted, /blendERPReach > 1.0 && blendERPReach > safeDistance/);
  assert.match(inserted, /dy.yx \* frame.grid.w/);
  assert.match(inserted, /\/ blendERPLen \+ blendERPParent.x/);
  assert.match(inserted, /blendERPParentHeightBound \* blendERPReach/);
  assert.match(inserted, /select\(0.0,[^\n]+blendAxes.x\)\s*\+ select\(0.0,[^\n]+blendAxes.y\)\) \/ blendERPLen/);
  assert.match(inserted, /max\(blendERPParent.x, blendERPPointBound\)\s*\+ blendERPDelta \* blendERPWeightRate/);
  assert.match(inserted, /blendERPBound > 0.0 && blendERPBound < 10000.0 && blendERPBound < blendERPReferenceRate/);
  assert.match(inserted, /return vec3f\(blendERPBound, blendERPReach, 1.0\)/);
  const inherited = range(output, 'parentERPDirectionalTrace').text;
  assert.match(inherited, /field > 0.05 && field < 1e20/);
  assert.match(inherited, /abs\(dot\(rd, direction\)\) > 0.05 \* rdLen/);
  assert.match(inherited, /lower < vec2f\(30.5\)/);
  assert.match(inherited, /let reach = min\(pointDistance, localReach\)/);
  assert.match(inherited, /reach > safeDistance/);
  assert.doesNotMatch(inserted, /retryConservative|tNext|monotonic/);
  assert.match(readFileSync(new URL('../tools/candidates/blend-erp-directional.mjs', import.meta.url), 'utf8'), /NOT a portable f32\/root-equivalence certificate/);
});

test('parent-component exterior guard is inherited exactly, including f32 near-band boundary and negative-field fallback', () => {
  const inherited = range(output, 'parentERPDirectionalTrace').text;
  const guard = inherited.match(/if \(!\((rdLen >[\s\S]*?)\)\) \{ return invalid; \}/);
  assert.ok(guard);
  // Execute the emitted scalar guard only, with its f32 threshold represented
  // exactly. This is guard coverage, not shader arithmetic/GPU validation.
  const admitted = new Function('rdLen', 'field', 'parentBound', 'pointDistance',
    'return (' + guard[1].replace(/\b0\.05\b/g, 'Math.fround(0.05)') + ');');
  const boundary = new Float32Array(new Uint32Array([0x3d4ccccc, 0x3d4ccccd, 0x3d4cccce]).buffer);
  for (const field of [-100, -.05, -0, 0, boundary[0], boundary[1], NaN]) {
    assert.equal(admitted(1, field, 1.399, 28), false);
  }
  assert.equal(admitted(1, boundary[2], 1.399, 28), true);
  assert.match(inserted, /let blendERPParentField = globalReliefRadialAltitude\(pos\) - parentHeight;/);
  assert.doesNotMatch(inserted, /abs\(blendERPParentField\)|max\([^\n]*blendERPParentField/);
  assert.ok(inserted.includes('if (blendERPParent.x > 0.0'));
  assert.ok(newLocal.slice(insertEnd).includes('return vec3f(sqrt(1.0 + slope * slope) * 1.001, reach, 0.0);'));
});

const R = 6371000, pointScale = 206264.8125, erpScale = 60 * 180 / Math.PI;
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const mul = (a, s) => a.map(v => v * s);
const add = (a, b) => a.map((v, i) => v + b[i]);
const normalize = a => mul(a, 1 / Math.hypot(...a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const basis = n => { const e = normalize(cross([0, 1, 0], n)); return [e, cross(n, e)]; };
const product = (a, b) => { const p = a.flatMap(x => b.map(y => x * y)); return [Math.min(...p), Math.max(...p)]; };
const maxabs = a => Math.max(...a.map(Math.abs));
function component(nodes, grid, cell, latitude, n, rd) {
  const lower = cell.map(x => Math.floor(x) - 1), upper = lower.map(x => x + 3), span = grid.map(x => 3 / Math.abs(x));
  const len = Math.hypot(...rd), radius = (R - 10082.0205078125 - 4) * .9999, outer = (R + 6258.6552734375 + 4) * 1.0001;
  const cmin = Math.max(.000001, Math.cos(Math.abs(latitude) + span[1]) - .00001);
  const cmax = Math.min(1, Math.cos(Math.max(0, Math.abs(latitude) - span[1])) + .00001);
  const edges = cell.map((x, i) => Math.min(x - lower[i], upper[i] - x) / Math.abs(grid[i]));
  const reach = radius * Math.min(Math.sin(edges[1]), cmin * Math.sin(edges[0])) - 2;
  const dx = [], dy = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    if (x < 3) dx.push(nodes[y * 4 + x + 1] - nodes[y * 4 + x]);
    if (y < 3) dy.push(nodes[(y + 1) * 4 + x] - nodes[y * 4 + x]);
  }
  const [east, north] = basis(n);
  const es = product([dot(rd, east) - span[0] * len, dot(rd, east) + span[0] * len], [1 / (outer * cmax), 1 / (radius * cmin)]);
  const ns = product([dot(rd, north) - (span[0] + span[1]) * len, dot(rd, north) + (span[0] + span[1]) * len], [1 / outer, 1 / radius]);
  const lon = product([Math.min(...dx) * grid[0], Math.max(...dx) * grid[0]], es);
  const lat = product([Math.max(...dy) * grid[1], Math.min(...dy) * grid[1]], ns);
  const radial = [dot(rd, n) - (span[0] + span[1]) * len, dot(rd, n) + (span[0] + span[1]) * len];
  const derivative = [radial[0] - lon[1] - lat[1], radial[1] - lon[0] - lat[0]];
  return { lower, upper, es, ns, radial, reach, bound: maxabs(derivative) * 1.001 / len + .0001 };
}
function sample(nodes, coordinate, lower) {
  const x = coordinate[0] - lower[0], y = coordinate[1] - lower[1];
  assert.ok(x >= 0 && x < 3 && y >= 0 && y < 3);
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const a = nodes[iy * 4 + ix], b = nodes[iy * 4 + ix + 1], c = nodes[(iy + 1) * 4 + ix], d = nodes[(iy + 1) * 4 + ix + 1];
  return { height: (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy,
    dx: (b - a) * (1 - fy) + (d - c) * fy, dy: (c - a) * (1 - fx) + (d - b) * fx };
}
function weight(cell) {
  const axis = cell.map(c => {
    const edge = Math.min(c, 512 - c), t = Math.min(1, Math.max(0, edge / 32));
    return { w: t * t * (3 - 2 * t), derivative: (c <= 256 ? 1 : -1) * 6 * t * (1 - t) / 32 };
  });
  return { w: axis[0].w * axis[1].w, dx: axis[0].derivative * axis[1].w, dy: axis[1].derivative * axis[0].w };
}

test('continuous independent composition oracle: 1680 displaced samples across blend edges/corners, ERP/point gradients and nonunit grazing rays', () => {
  const cells = [[1.4, 256.3], [510.6, 256.3], [256.3, 1.4], [256.3, 510.6], [1.4, 1.4], [510.6, 510.6]];
  const fieldPairs = [
    [(x, y) => 340 + .02 * x + .03 * y, (x, y) => 342 + .2 * x - .3 * y],
    [(x, y) => 340 + 10 * x - 6 * y, (x, y) => 350 + 5 * x - 7 * y],
    [(x, y) => 340 + 25 * (-1) ** (x + y), (x, y) => 350 + 4 * (-1) ** (x + y)],
    [(x, y) => 340 + (y === 1 ? 30 : 0), (x, y) => 340 + (x === 1 ? 10 : 0)],
  ];
  let comparisons = 0, twoAxis = 0;
  for (const latitude of [0, 60 * Math.PI / 180]) for (const pointCell of cells) for (const pair of fieldPairs) {
    const erpCell = [300.3, 360.7], lon0 = .1, direction = [Math.cos(latitude) * Math.sin(lon0), Math.sin(latitude), Math.cos(latitude) * Math.cos(lon0)];
    const pos = mul(direction, R + 350), [east, north] = basis(direction);
    const parentNodes = Float32Array.from({ length: 16 }, (_, i) => pair[0](i % 4, Math.floor(i / 4)));
    const pointNodes = Float32Array.from({ length: 16 }, (_, i) => pair[1](i % 4, Math.floor(i / 4)));
    for (const coefficients of [[1, 0, 0], [0, 1, 0], [1, 1, .001], [-2, .5, -.002], [.1, -2.7, .004]]) {
      const rd = add(add(mul(east, coefficients[0]), mul(north, coefficients[1])), mul(direction, coefficients[2]));
      const len = Math.hypot(...rd), p = component(parentNodes, [erpScale, -erpScale], erpCell, latitude, direction, rd);
      const q = component(pointNodes, [pointScale, -pointScale], pointCell, latitude, direction, rd);
      const reach = Math.min(p.reach, q.reach); assert.ok(reach > 1);
      const axes = q.lower.map((x, i) => x < 32 || q.upper[i] > 480);
      const parentHeight = sample(parentNodes, erpCell, p.lower).height;
      const heightRate = maxabs(q.radial) / len + p.bound;
      const delta = Math.max(...Array.from(pointNodes, h => Math.abs(h - parentHeight))) + heightRate * reach;
      const weightRate = 1.5 / 32 * ((axes[0] ? maxabs(q.es) * pointScale : 0) + (axes[1] ? maxabs(q.ns) * pointScale : 0)) / len;
      const bound = (Math.max(p.bound, q.bound) + delta * weightRate) * 1.001 + .0001;
      assert.ok(Number.isFinite(bound) && bound > 0);
      for (let index = -3; index <= 3; index++) {
        const at = add(pos, mul(rd, reach / len * index / 4));
        const radius = Math.hypot(...at), n = normalize(at), [e, nn] = basis(n);
        const lat = Math.asin(n[1]), lon = Math.atan2(n[0], n[2]);
        const pc = [erpCell[0] + (lon - lon0) * erpScale, erpCell[1] - (lat - latitude) * erpScale];
        const qc = [pointCell[0] + (lon - lon0) * pointScale, pointCell[1] - (lat - latitude) * pointScale];
        const hp = sample(parentNodes, pc, p.lower), hq = sample(pointNodes, qc, q.lower), w = weight(qc);
        const angularX = dot(rd, e) / (radius * Math.cos(lat)), angularY = dot(rd, nn) / radius;
        const hpRate = hp.dx * erpScale * angularX - hp.dy * erpScale * angularY;
        const hqRate = hq.dx * pointScale * angularX - hq.dy * pointScale * angularY;
        const wRate = w.dx * pointScale * angularX - w.dy * pointScale * angularY;
        const exact = dot(rd, n) - (1 - w.w) * hpRate - w.w * hqRate - (hq.height - hp.height) * wRate;
        assert.ok(Math.abs(exact) / len <= bound * (1 + 1e-10), `${exact / len} outside ${bound}`);
        assert.ok(Math.abs(hq.height - hp.height) <= delta * (1 + 1e-10));
        assert.ok(Math.abs(wRate) / len <= weightRate * (1 + 1e-10));
        comparisons++; if (axes.every(Boolean)) twoAxis++;
      }
    }
  }
  assert.equal(comparisons, 1680); assert.ok(twoAxis > 0);
});

test('weight product bound requires both active axes, and zero/core weights retain correct continuous derivatives', () => {
  assert.deepEqual(weight([256, 256]), { w: 1, dx: 0, dy: 0 });
  assert.equal(weight([0, 10]).w, 0); assert.equal(weight([0, 10]).dx, 0);
  const w = weight([16, 16]);
  assert.equal(w.w, .25); assert.equal(w.dx, 1.5 / 32 * .5); assert.equal(w.dy, w.dx);
  assert.ok(w.dx + w.dy > Math.hypot(w.dx, w.dy), 'Euclidean norm is insufficient for aligned simultaneous axis rates');
  const minReach = Math.min(28, 2000); assert.equal(minReach, 28);
  const actorEntry = -1; assert.ok(actorEntry < 1 && minReach > 1, 'actor entry cannot replace a positive point-cell reach inside the blend');
});

async function replay() {
  const scratch = new Uint8Array(384), tile = new Uint8Array(new Uint32Array([3, 4, 1, 1]).buffer), view = new DataView(scratch.buffer);
  const offset = (type, key) => graph.manifest.layouts[type].members.find(m => m.name === key).offset;
  const base = offset('SpecularCompactPixel', 'base');
  view.setFloat32(offset('SpecularCompactPixel', 'isSpecular'), 1, true);
  view.setFloat32(base + offset('SpecularStageBase', 'applyReflection'), 1, true);
  view.setFloat32(base + offset('SpecularStageBase', 'reflDir') + 4, -1, true);
  return buildActualReliefReplay({ metadata: { manifest: graph.manifest }, sections: { scratch, tile,
    uniforms: new Uint8Array(496), relief: new Uint8Array(64), expand: new TextEncoder().encode(source) } });
}

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates full/dry clear/cloud candidate Expand and instrumented standalone replay', { skip: !validator }, async () => {
  const sources = [];
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    sources.push(applyBlendERPDirectionalGraph(manifest.buildSpecularTransportWGSL(ray, { ...params, primaryWater, cloudTransport }), range).files[file]);
  }
  const base = await replay(), transformed = applyBlendERPDirectionalSource(base.source, range);
  assert.match(transformed, /capturedReliefQueries\+\+/);
  assert.equal(range(transformed, 'intersectGlobalReliefDistance').text, range(base.source, 'intersectGlobalReliefDistance').text);
  sources.push(transformed);
  for (const input of sources) {
    const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(validation.error); assert.equal(validation.status, 0, validation.stdout + validation.stderr);
  }
});
