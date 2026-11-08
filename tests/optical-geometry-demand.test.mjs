import test from 'node:test';
import assert from 'node:assert/strict';
import { planOpticalGeometryDemand as plan, planOpticalGeometryTransition as transition } from '../engine/render/optical-geometry-demand.mjs';
import { loadOpticalLabMotionFrames } from '../tools/helpers/optical-lab-motion-frames.mjs';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';

const camera = () => ({ position: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0],
  width: 512, height: 320, fov: 60, apertureDiameter: .3, focusDistance: 4, ySign: -1 });
const box = (min, max) => ({ min, max });
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const normalizedAxes = c => [c.right, c.up, c.forward].map(a => { const n = Math.hypot(...a); return a.map(v => v / n); });
// Independent inverse via pivoted elimination, not the planner's cross products.
function coefficients(axes, point) {
  const rows = point.map((v, row) => [...axes.map(a => a[row]), v]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const divisor = rows[col][col]; assert.ok(Math.abs(divisor) > 1e-12);
    for (let k = col; k < 4; k++) rows[col][k] /= divisor;
    for (let row = 0; row < 3; row++) if (row !== col) {
      const factor = rows[row][col];
      for (let k = col; k < 4; k++) rows[row][k] -= factor * rows[col][k];
    }
  }
  return rows.map(row => row[3]);
}
function covered(result, x, y) {
  if (x < 0 || y < 0 || x >= result.size[0] || y >= result.size[1]) return true;
  return result.words[Math.floor(y / 8) * result.tileSize[0] + Math.floor(x / 8)] === 1;
}
let seed = 0x29af351d;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
// Independent geometry oracle: intersect the line lens->object with the actual
// spherical focus surface, then pinhole-project the intersection. It does not
// use the planner's shift inequality or rectangle expansion.
function projectLens(c, point, lx, ly) {
  const axes = normalizedAxes(c), [right, up] = axes;
  const origin = c.position.map((v, i) => v + right[i] * lx + up[i] * ly);
  const offset = origin.map((v, i) => v - c.position[i]), direction = point.map((v, i) => v - origin[i]);
  const a = dot(direction, direction), b = 2 * dot(offset, direction), cc = dot(offset, offset) - c.focusDistance ** 2;
  const t = (-b + Math.sqrt(b * b - 4 * a * cc)) / (2 * a);
  assert.ok(t > 0);
  const q = offset.map((v, i) => v + t * direction[i]), focal = c.height / Math.tan(c.fov * Math.PI / 360);
  const local = coefficients(axes, q);
  return [c.width / 2 + focal * local[0] / local[2], c.height / 2 + c.ySign * focal * local[1] / local[2]];
}

test('empty bounds produce fresh zero mask; rectangle metadata frozen and exact coarse OR has no input aliases', () => {
  const c = camera(), empty = plan({ camera: c, bounds: [] });
  assert.ok(empty.words.every(v => v === 0)); assert.equal(empty.global, false); assert.equal(empty.maxRadius, 0);
  assert.equal(empty.callerContractsRequired, true); assert.equal(empty.portableWgslCertificate, false);
  const input = { camera: c, bounds: [box([-.2, -.3, 2], [.2, .3, 2.2]), box([1, 0, 5], [1.5, .5, 6])] };
  const before = structuredClone(input), result = plan(input);
  assert.deepEqual(input, before); assert.ok(Object.isFrozen(result) && Object.isFrozen(result.rects));
  for (const rect of result.rects) assert.ok(Object.isFrozen(rect));
  for (let y = 0; y < result.tileSize[1]; y++) for (let x = 0; x < result.tileSize[0]; x++) {
    const expected = result.rects.some(([a, b, d, e]) => a < (x + 1) * 8 && d > x * 8 && b < (y + 1) * 8 && e > y * 8);
    assert.equal(result.words[y * result.tileSize[0] + x], Number(expected));
  }
  result.words.fill(7); input.bounds[0].min.fill(-999);
  assert.ok(empty.words.every(v => v === 0)); assert.notEqual(plan(before).words[0], 7);
});

test('independent spherical-focus projections are enclosed for near/far/side boxes and rolled/pitched/skewed F32 cameras', () => {
  const orientations = [camera(), { ...camera(), ySign: 1 }, { ...camera(), position: [3, -2, 5],
    right: [Math.cos(.3), Math.sin(.3), 0], up: [-Math.sin(.3), Math.cos(.3), 0] },
  { ...camera(), forward: [0, -Math.sin(.4), Math.cos(.4)], up: [0, Math.cos(.4), Math.sin(.4)] },
  { ...camera(), position: [.5, -.3, 1], right: [1, .025, .01].map(Math.fround),
    up: [.01, 1, .04].map(Math.fround), forward: [.03, -.05, 1].map(Math.fround) }];
  let witnesses = 0;
  for (const c of orientations) for (let i = 0; i < 48; i++) {
    const z = i % 2 ? 8 + random() * 6 : 1 + random() * 2;
    const local = [(random() - .5) * 3, (random() - .5) * 2, z];
    const center = c.position.map((v, a) => v + c.right[a] * local[0] + c.up[a] * local[1] + c.forward[a] * z);
    const b = box(center.map(v => v - .05), center.map(v => v + .05)), result = plan({ camera: c, bounds: [b] });
    assert.equal(result.global, false);
    for (let j = 0; j < 80; j++) {
      const point = b.min.map((v, a) => v + random() * (b.max[a] - v));
      const theta = random() * 2 * Math.PI, radius = Math.sqrt(random()) * c.apertureDiameter / 2;
      const xy = projectLens(c, point, radius * Math.cos(theta), radius * Math.sin(theta));
      assert.ok(covered(result, ...xy));
      if (xy[0] >= 0 && xy[1] >= 0 && xy[0] < c.width && xy[1] < c.height) witnesses++;
    }
  }
  assert.ok(witnesses > 1000);
});

test('camera-plane crossings, aperture/focus degeneracy and numeric overflow become FULL, never radius clamping', () => {
  const c = camera();
  const behind = plan({ camera: c, bounds: [box([-1, -1, -3], [1, 1, -1])] });
  assert.equal(behind.global, false); assert.ok(behind.words.every(v => !v));
  for (const input of [
    { camera: c, bounds: [box([-1, -1, -1], [1, 1, 2])] },
    { camera: { ...c, apertureDiameter: 8 }, bounds: [box([0, 0, 1], [1, 1, 2])] },
    { camera: { ...c, fov: Number.MIN_VALUE }, bounds: [box([0, 0, 1], [1, 1, 2])] }
  ]) {
    const result = plan(input); assert.equal(result.global, true); assert.ok(result.reasons.length > 0);
    assert.ok(result.words.every(v => v === 1)); assert.deepEqual(result.rects, [[0, 0, c.width, c.height]]);
  }
  const wide = plan({ camera: { ...c, apertureDiameter: 6 }, bounds: [box([0, 0, 1], [.1, .1, 1.1])] });
  assert.equal(wide.global, false); assert.ok(wide.maxRadius > 384);
  const pinhole = plan({ camera: { ...c, apertureDiameter: 0 }, bounds: [box([0, 0, 4], [0, 0, 4])] });
  assert.ok(pinhole.maxRadius >= 2); assert.ok(pinhole.rects.length > 0);
});

test('strict camera/list/coordinate budgets reject malformed inputs; degenerate nonzero bases become FULL', () => {
  const c = camera(), b = box([0, 0, 1], [1, 1, 2]);
  for (const changed of [{ width: 0 }, { height: 16385 }, { width: 4096, height: 4096 }, { ySign: 0 },
    { fov: 0 }, { fov: NaN }, { apertureDiameter: -1 }, { focusDistance: 0 },
    { right: [0, 0, 0] }, { forward: [0, 0, 0] }, { position: [Infinity, 0, 0] }])
    assert.throws(() => plan({ camera: { ...c, ...changed }, bounds: [b] }));
  for (const bounds of [null, new Array(1), Array(129).fill(b), [{ min: [1, 0, 0], max: [0, 1, 1] }],
    [{ min: [0, 0, 0], max: [1e10, 1, 1] }], [{ min: new Array(3), max: [1, 1, 1] }]])
    assert.throws(() => plan({ camera: c, bounds }));
  for (const changed of [{ up: [1, 0, 0] }, { up: [1, 1e-8, 0] }, { forward: [1, 0, 0] }]) {
    const result = plan({ camera: { ...c, ...changed }, bounds: [b] });
    assert.equal(result.global, true); assert.ok(result.reasons.includes('unsupported-camera-basis'));
    assert.ok(result.words.every(v => v === 1));
  }
});

test('physical lens norm uses R/U correlation but independent normalization removes raw-axis scales', () => {
  const c = camera(), b = box([-.1, -.1, 1], [.1, .1, 1.1]);
  const skew = { ...c, right: [1, 0, 0], up: [.8, .6, 0], apertureDiameter: 6 };
  // r=3 < F=4, but the correlated physical aperture reaches beyond the sphere.
  const full = plan({ camera: skew, bounds: [b] }); assert.equal(full.global, true);
  assert.ok(full.reasons.includes('aperture-reaches-focus-sphere'));
  const baseline = plan({ camera: c, bounds: [b] });
  const scaled = plan({ camera: { ...c, right: [3, 0, 0], up: [0, .25, 0], forward: [0, 0, 7] }, bounds: [b] });
  assert.deepEqual(scaled.words, baseline.words); assert.deepEqual(scaled.rects, baseline.rects);
});

test('actual frame16/frame64 character roots work under authored and downward camera bases; retained mixed character coverage is included', async () => {
  const { frames } = await loadOpticalLabMotionFrames();
  const retained = await createOpticalEvidenceReader(new URL('../docs/evidence/aperture-visibility-coverage-20261108/', import.meta.url));
  const savedUniform = await retained.readArtifact('uniform.bin');
  let downward;
  for (const frame of [frames[15], frames[63]]) for (const pitched of [false, true]) {
    const u = pitched ? savedUniform : frame.uniform;
    const axis = start => [0, 1, 2].map(i => u.readFloatLE((start + i) * 4));
    const normalize = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
    const c = { ...camera(), position: axis(4), right: normalize(axis(76)), up: normalize(axis(80)), forward: normalize(axis(72)),
      fov: u.readFloatLE(7 * 4), apertureDiameter: u.readFloatLE(40), focusDistance: u.readFloatLE(44) };
    const data = frame.buildBvh(), b = box([...data.subarray(0, 3)], [...data.subarray(4, 7)]);
    const result = plan({ camera: c, bounds: [b] }); assert.equal(result.global, false);
    for (let i = 0; i < 200; i++) {
      const point = b.min.map((v, a) => v + random() * (b.max[a] - v)), theta = random() * 2 * Math.PI;
      const xy = projectLens(c, point, Math.cos(theta) * .15, Math.sin(theta) * .15);
      assert.ok(covered(result, ...xy));
    }
    if (frame.frame === 64 && pitched) downward = result;
  }
  const counts = await retained.readArtifact('counts.bin'); let mixed = 0;
  for (let p = 0; p < 512 * 320; p++) {
    const character = counts.readFloatLE(p * 16);
    if (character > 0 && character < 64) { mixed++; assert.ok(covered(downward, p % 512, Math.floor(p / 512))); }
  }
  assert.equal(mixed, 8960);
  // Only the supplied character root is covered, not floor, shadows, reflections
  // or any unlisted class. Retained depths are not complete geometry evidence.
});

function rectangularPlan(width, height, rects, global = false) {
  const tileSize = [Math.ceil(width / 8), Math.ceil(height / 8)], words = new Uint32Array(tileSize[0] * tileSize[1]);
  for (let y = 0; y < tileSize[1]; y++) for (let x = 0; x < tileSize[0]; x++)
    words[y * tileSize[0] + x] = Number(rects.some(([a, b, c, d]) => a < x * 8 + 8 && c > x * 8 && b < y * 8 + 8 && d > y * 8));
  return { size: [width, height], tileSize, words, rects, global };
}

function bilinearTransition(out, x, y) {
  const [w, h] = out.weightSize, qx = (x + .5) / 8 - .5, qy = (y + .5) / 8 - .5;
  const bx = Math.floor(qx), by = Math.floor(qy), fx = qx - bx, fy = qy - by;
  let sum = 0;
  for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
    const xx = Math.max(0, Math.min(w - 1, bx + dx)), yy = Math.max(0, Math.min(h - 1, by + dy));
    sum += out.weights[yy * w + xx] * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
  }
  return sum;
}

test('coarse transition matches independent brute-force tile distances and covers all positive bilinear pixels', () => {
  for (let trial = 0; trial < 80; trial++) {
    const width = 1 + Math.floor(random() * 25), height = 1 + Math.floor(random() * 21), rects = [];
    for (let i = 0; i < 1 + trial % 5; i++) {
      const x0 = Math.floor(random() * width), y0 = Math.floor(random() * height);
      rects.push([x0, y0, x0 + 1 + Math.floor(random() * (width - x0)), y0 + 1 + Math.floor(random() * (height - y0))]);
    }
    const input = rectangularPlan(width, height, rects), before = structuredClone(input);
    for (const transitionPixels of [1, 7, 16, 128]) {
      const out = transition({ plan: input, transitionPixels });
      const expectedWords = new Uint32Array(input.words.length);
      const [tw, th] = input.tileSize, expectedWeights = new Float32Array(tw * th), fade = Math.ceil(transitionPixels / 8);
      assert.deepEqual(out.weightSize, input.tileSize); assert.equal(out.weights.length, input.words.length);
      assert.deepEqual(out.coreWords, input.words); assert.equal(out.guardTiles, 1); assert.equal(out.fadeTiles, fade);
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        let distance = Infinity;
        for (let cy = 0; cy < th; cy++) for (let cx = 0; cx < tw; cx++) if (input.words[cy * tw + cx])
          distance = Math.min(distance, Math.max(Math.abs(x - cx), Math.abs(y - cy)));
        const t = Math.min(1, Math.max(0, distance - 1) / fade);
        expectedWeights[y * tw + x] = Math.fround(1 - t * t * (3 - 2 * t));
      }
      assert.deepEqual(out.weights, expectedWeights);
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        for (let yy = Math.max(0, y - 1); yy <= Math.min(th - 1, y + 1); yy++)
          for (let xx = Math.max(0, x - 1); xx <= Math.min(tw - 1, x + 1); xx++)
            if (expectedWeights[yy * tw + xx] > 0) expectedWords[y * tw + x] = 1;
      }
      assert.deepEqual(out.words, expectedWords);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const reconstructed = bilinearTransition(out, x, y), tile = Math.floor(y / 8) * tw + Math.floor(x / 8);
        if (input.words[tile]) assert.equal(reconstructed, 1, 'all four taps on every core tile pixel stay one');
        if (reconstructed > 0) assert.equal(out.words[tile], 1);
      }
      assert.deepEqual(out.rects, rects); assert.ok(Object.isFrozen(out) && Object.isFrozen(out.rects));
    }
    assert.deepEqual(input, before);
  }
});

test('coarse transition has the one-tile guard and default half fade, preserves empty/FULL and owns snapshots', () => {
  const input = rectangularPlan(80, 64, [[24, 24, 32, 32]]), out = transition({ plan: input });
  assert.equal(out.weights[3 * 10 + 3], 1); assert.equal(out.weights[3 * 10 + 4], 1);
  assert.equal(out.weights[3 * 10 + 5], .5); assert.equal(out.weights[3 * 10 + 6], 0);
  assert.equal(out.words[3 * 10 + 6], 1); assert.equal(out.words[3 * 10 + 7], 0);
  const again = transition({ plan: input }); assert.deepEqual(again.coreWords, input.words);
  assert.ok(transition({ plan: rectangularPlan(1, 17, []) }).weights.every(v => v === 0));
  const full = transition({ plan: rectangularPlan(17, 1, [[0, 0, 17, 1]], true) });
  assert.ok(full.weights.every(v => v === 1) && full.words.every(v => v === 1));
  const savedRect = out.rects[0].slice(); input.rects[0].fill(0); input.size[0] = 1; input.words.fill(0);
  assert.deepEqual(out.rects[0], savedRect); assert.deepEqual(out.size, [80, 64]);
  assert.notEqual(out.words, again.words); out.weights.fill(0); out.words.fill(0); out.coreWords.fill(0);
  assert.ok(again.weights.some(v => v === 1)); assert.ok(again.coreWords.some(v => v === 1));
  assert.ok(full.weights.every(v => v === 1));
});

test('transition validates plan extents/rectangles/coarse mask/budgets and strict integer width', () => {
  const make = () => rectangularPlan(17, 9, [[1, 2, 5, 7]]);
  for (const transitionPixels of [0, -1, 129, 1.5, NaN, Infinity, null, '16'])
    assert.throws(() => transition({ plan: make(), transitionPixels }));
  const mutations = [
    p => { p.size = [4096, 4096]; }, p => { p.size = [16385, 1]; }, p => { p.size = new Array(2); },
    p => { p.tileSize[0]++; }, p => { p.words = new Uint32Array(0); }, p => { p.words[0] = 2; },
    p => { p.words.fill(0); }, p => { p.rects = new Array(1); }, p => { p.rects = Array(129).fill([0, 0, 1, 1]); },
    p => { p.rects[0][2] = 18; }, p => { p.rects[0][0] = -1; }, p => { p.rects[0][0] = 1.5; },
    p => { p.rects[0] = [2, 2, 2, 3]; }, p => { p.global = true; }, p => { p.global = 0; },
    p => { p.rects = []; }
  ];
  for (const mutate of mutations) { const p = make(); mutate(p); assert.throws(() => transition({ plan: p })); }
  if (typeof SharedArrayBuffer === 'function') {
    const p = make(); p.words = new Uint32Array(new SharedArrayBuffer(p.words.byteLength));
    assert.throws(() => transition({ plan: p }));
  }
  const p = rectangularPlan(17, 9, [[0, 0, 17, 9]], true); p.words[0] = 0;
  assert.throws(() => transition({ plan: p }), /mask/);
});
