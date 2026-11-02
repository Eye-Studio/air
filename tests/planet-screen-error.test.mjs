import test from 'node:test';
import assert from 'node:assert/strict';
import { boundPlanetMeshCellScreenError as bound, createPlanetScreenErrorPlan as plan } from '../engine/terrain/planet-screen-error.mjs';
import { createPlanetSurfaceCellMesh } from '../engine/terrain/planet-surface-mesh.mjs';

const R = 6371000;
const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
const cell = { face: 'pz', level: 0, x: 0, y: 0 };
const dot = (a, b) => a.reduce((s, n, i) => s + n * b[i], 0);
const sub = (a, b) => a.map((n, i) => n - b[i]);
const unit = a => a.map(n => n / Math.hypot(...a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const record = a => Object.fromEntries(['x', 'y', 'z'].map((k, i) => [k, a[i]]));
const view = (altitude = 200000, extra = {}) => ({ position: { x: 0, y: 0, z: R + altitude },
  forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60, ...extra });
const source = () => ({ generation: 'independent-v1', radius: R,
  query: () => ({ generation: 'independent-v1', minimum: 0, maximum: 0 }) });
const options = extra => ({ cell, radius: R, cells: 16, minimumHeight: 0, maximumHeight: 0, views: [view()], ...extra });
const world = (m, i) => ['x', 'y', 'z'].map((k, j) => m.anchor[k] + m.positions[3 * i + j]);

// The oracle uses the actual sampled vertex directions and packed triangles,
// not the bound's angle/curvature/distance formulas.
function makeMesh(address, cells, field = () => 0, edges = {}) {
  const m = createPlanetSurfaceCellMesh({ cell: address, radius: R, cells, generation: 'independent-v1',
    bodySplit: true, edgeRefinement: edges, relief: { verticalCrs: 3855, sampleHeight: field } });
  // Avoid recovering direction from asin(latitude): it loses polar horizontal
  // precision at deep levels. The emitted high/low pair retains source positions.
  const directions = Array.from(m.heights, (_, i) => unit([0, 1, 2].map(k => m.bodyHigh[3 * i + k] + m.bodyLow[3 * i + k])));
  return { ...m, directions };
}
function canonical(direction, field) {
  const d = unit(direction), lat = Math.asin(d[1]) * 180 / Math.PI;
  const lon = Math.atan2(d[0], d[2]) * 180 / Math.PI;
  return d.map(n => n * (R + field(lat, lon)));
}
function* samples(m, field = () => 0) {
  const weights = [[1 / 3, 1 / 3, 1 / 3], [.05, .45, .5], [.8, .1, .1], [0, .5, .5]];
  for (let t = 0; t < m.indices.length; t += 3) {
    const ids = [...m.indices.subarray(t, t + 3)], vertices = ids.map(i => world(m, i));
    // Divide each direction by its dominant coordinate to recover cube UV
    // independently of the production cubePoint mapping, including fan vertices.
    const cube = ids.map(i => {
      const d = m.directions[i], scale = Math.max(...d.map(Math.abs));
      return d.map(n => n / scale);
    });
    for (const w of weights) {
      const p = [0, 1, 2].map(k => dot(w, vertices.map(v => v[k])));
      const uvPoint = [0, 1, 2].map(k => dot(w, cube.map(v => v[k])));
      yield { p, q: canonical(uvPoint, field) };
      yield { p, q: canonical(p, field) };
    }
  }
}
function project(p, v) {
  const f = unit(Object.values(v.forward));
  const right = unit(cross(f, Math.abs(f[1]) < .9 ? [0, 1, 0] : [1, 0, 0]));
  const up = cross(right, f), delta = sub(p, Object.values(v.position));
  const depth = dot(delta, f), focal = v.height / (2 * Math.tan(v.verticalFovDegrees * Math.PI / 360));
  return { x: focal * dot(delta, right) / depth, y: focal * dot(delta, up) / depth, depth };
}
function checkSamples(m, b, views, field = () => 0) {
  let projected = 0;
  for (const { p, q } of samples(m, field)) {
    const error = Math.hypot(...sub(p, q));
    assert.ok(error <= b.positionErrorMeters + 2e-8, `position ${error} > ${b.positionErrorMeters}`);
    views.forEach((v, i) => {
      const a = project(p, v), c = project(q, v);
      if (c.depth <= 0 || Math.abs(c.x) > v.width / 2 || Math.abs(c.y) > v.height / 2 || a.depth <= 0) return;
      projected++;
      const pixels = Math.hypot(a.x - c.x, a.y - c.y);
      assert.ok(pixels <= b.perView[i].pixels + 1e-7, `projection ${pixels} > ${b.perView[i].pixels}`);
    });
  }
  return projected;
}

test('packed actual triangles enclose flat and bounded relief on every face, including all stitched edges', () => {
  const field = (lat, lon) => 90 * Math.sin(lat * .7) * Math.cos(lon * .9);
  for (const face of faces) for (const level of [0, 3, 12, 24, 30]) {
    const address = { face, level, x: Math.floor(2 ** level / 2), y: Math.floor(2 ** level / 2) };
    for (const relief of [false, true]) {
      const f = relief ? field : () => 0;
      const m = makeMesh(address, 4, f, { minU: true, maxU: true, minV: true, maxV: true });
      const b = bound(options({ cell: address, cells: 4, minimumHeight: relief ? -90 : 0, maximumHeight: relief ? 90 : 0 }));
      assert.ok(m.maxPackingErrorMeters <= b.packingReserveMeters);
      checkSamples(m, b, [view()], f);
    }
  }
});

test('off-axis and wide-aspect actual projections obey bound, not naive focal*error/range', () => {
  const address = { face: 'pz', level: 7, x: 64, y: 64 }, m = makeMesh(address, 4);
  let projected = 0, naiveCounterexamples = 0;
  for (const angle of [0, 40, 70]) {
    const v = view(200000, { width: 4000, height: 720, position: { x: 200000, y: 0, z: R + 200000 },
      forward: record([Math.sin((angle - 45) * Math.PI / 180), 0, -Math.cos((angle - 45) * Math.PI / 180)]) });
    const b = bound(options({ cell: address, cells: 4, views: [v] }));
    projected += checkSamples(m, b, [v]);
    for (const { p, q } of samples(m)) {
      const a = project(p, v), c = project(q, v);
      if (a.depth <= 0 || c.depth <= 0 || Math.abs(c.x) > v.width / 2 || Math.abs(c.y) > v.height / 2) continue;
      const naive = v.height / (2 * Math.tan(Math.PI / 6)) * Math.hypot(...sub(p, q)) / Math.hypot(...sub(q, Object.values(v.position)));
      if (Math.hypot(a.x - c.x, a.y - c.y) > naive * 1.1) naiveCounterexamples++;
    }
  }
  assert.ok(projected > 100);
  assert.ok(naiveCounterexamples > 0, 'fixture must discriminate a range-only projection shortcut');
});

test('2:1 stitched coarse/fine boundary agrees and both actual triangle sets satisfy bounds', () => {
  for (const face of faces) {
    const coarse = makeMesh({ face, level: 2, x: 1, y: 1 }, 4, () => 0, { maxU: true });
    const fine = [2, 3].map(y => makeMesh({ face, level: 3, x: 4, y }, 4));
    let matches = 0;
    for (let i = 0; i < coarse.directions.length; i++) {
      const d = coarse.directions[i];
      for (const f of fine) for (let j = 0; j < f.directions.length; j++) {
        if (Math.hypot(...sub(d, f.directions[j])) > 1e-14) continue;
        matches++;
        assert.ok(Math.hypot(...sub(world(coarse, i), world(f, j))) <= coarse.maxPackingErrorMeters + f.maxPackingErrorMeters + 2e-8);
      }
    }
    assert.equal(matches, 10); // Shared midpoint appears in both fine siblings.
    for (const m of [coarse, ...fine]) checkSamples(m, bound(options({ cell: m.cell, cells: 4 })), [view()]);
  }
});

for (const altitude of [2, 200000, 10000000]) {
  test(`flat plan altitude=${altitude}m closes within 512 leaves without admission`, () => {
    const result = plan({ source: source(), views: [view(altitude)] });
    assert.ok(result.plan.cells.length >= 6 && result.plan.cells.length <= 512);
    assert.ok(result.maximumPixelError <= .75);
    assert.equal(result.gpuAdmitted, false);
    assert.equal(result.visibilityCertified, false);
    assert.equal(result.normalsCertified, false);
    assert.ok(Object.isFrozen(result) && Object.isFrozen(result.assessments));
    for (const face of faces) {
      const area = result.plan.cells.filter(c => c.face === face).reduce((s, c) => s + 4 ** -c.level, 0);
      assert.equal(area, 1, 'no missing or duplicated face area');
    }
  });
}

test('multiple views take the worst bound and jointly satisfy the pixel target', () => {
  const a = view(), b = view(200000, { position: { x: R + 200000, y: 0, z: 0 }, forward: { x: -1, y: 0, z: 0 } });
  const both = bound(options({ views: [a, b] }));
  assert.equal(both.pixels, Math.max(bound(options({ views: [a] })).pixels, bound(options({ views: [b] })).pixels));
  // Two disjoint views need not fit a single-view leaf budget; rejection is
  // required to be atomic, not permission to omit either view's demands.
  assert.throws(() => plan({ source: source(), views: [a, b], maxLeaves: 64 }), /leaf budget/);
  const result = plan({ source: source(), views: [a, b], maxLeaves: 512 });
  assert.ok(result.plan.cells.length <= 512);
  for (const assessment of result.assessments) {
    assert.equal(assessment.perView.length, 2);
    assert.ok(assessment.perView.every(v => v.pixels <= .75));
  }
});

test('near/inside shell stays unresolved and opposite-looking view can be outside cone', () => {
  const near = bound(options({ views: [view(0)] }));
  assert.equal(near.pixels, Infinity);
  const away = bound(options({ cell: { face: 'pz', level: 5, x: 16, y: 16 },
    views: [view(200000, { forward: { x: 0, y: 0, z: 1 } })] }));
  assert.equal(away.pixels, 0);
  assert.equal(away.perView[0].outsideViewCone, true);
});

test('invalid domains and accessor data reject without executing getters', () => {
  for (const extra of [{ radius: 0 }, { radius: Infinity }, { cells: 3 }, { cells: 256 },
    { minimumHeight: 1, maximumHeight: 0 }, { minimumHeight: -R }, { maximumHeight: NaN },
    { views: [] }, { views: Array(9).fill(view()) }, { cell: { ...cell, level: 31 } },
    { cell: { ...cell, x: 1 } }, { cell: { ...cell, face: 'bad' } }]) assert.throws(() => bound(options(extra)));
  for (const extra of [{ width: 0 }, { height: 1.5 }, { width: 32769 }, { verticalFovDegrees: 170 },
    { verticalFovDegrees: 0 }, { position: { x: NaN, y: 0, z: R } }, { forward: { x: 0, y: 0, z: 0 } }]) {
    assert.throws(() => bound(options({ views: [view(200000, extra)] })));
  }
  let calls = 0;
  const bad = { ...cell, get face() { calls++; return 'pz'; } };
  assert.throws(() => bound(options({ cell: bad })), /data property/);
  assert.throws(() => bound(options({ views: [{ ...view(), get position() { calls++; return {}; } }] })), /data property/);
  assert.equal(calls, 0);
});

test('budget, max-level, source generation and source failures never return partial plans', () => {
  for (const extra of [{ maxLeaves: 6 }, { maxLevel: 0 }, { maxLeaves: 5 }, { maxLevel: 31 },
    { pixelError: 0 }, { pixelError: NaN }, { cells: 3 }]) {
    assert.throws(() => plan({ source: source(), views: [view(2)], ...extra }));
  }
  const s = source();
  let calls = 0;
  s.query = address => { assert.ok(Object.isFrozen(address)); calls++;
    return { generation: calls < 8 ? s.generation : 'changed', minimum: 0, maximum: 0 }; };
  assert.throws(() => plan({ source: s, views: [view(2)] }), /generation changed/);
  const failure = new Error('source unavailable');
  assert.throws(() => plan({ source: { ...source(), query() { throw failure; } }, views: [view()] }), e => e === failure);
  for (const query of [() => Promise.resolve({}), () => ({ generation: 'independent-v1', minimum: 2, maximum: 1 }),
    () => ({ generation: 'independent-v1', minimum: 0, maximum: Infinity })]) {
    assert.throws(() => plan({ source: { ...source(), query }, views: [view()] }));
  }
  assert.ok(plan({ source: source(), views: [view()] }).maximumPixelError <= .75, 'failure cannot poison next invocation');
});

test('source receives unique frozen cells and callback cannot mutate snapshotted views', () => {
  const v = view(), seen = new Set(), s = source();
  s.query = c => {
    const key = `${c.face}/${c.level}/${c.x}/${c.y}`;
    assert.ok(!seen.has(key)); seen.add(key);
    assert.ok(Object.isFrozen(c));
    v.position.z = 0; v.forward.z = 1; v.height = 1;
    return { generation: s.generation, minimum: 0, maximum: 0 };
  };
  const result = plan({ source: s, views: [v] });
  const control = plan({ source: source(), views: [view()] });
  assert.deepEqual(result.plan, control.plan);
  assert.deepEqual(result.assessments, control.assessments);
  assert.equal(result.sourceQueries, seen.size);
});

test('finite forward components whose norm overflows must reject or preserve the equivalent direction', () => {
  const v = view(200000, { position: { x: R + 200000, y: 0, z: R + 200000 },
    forward: { x: -1, y: 0, z: -1 } });
  const address = { face: 'pz', level: 5, x: 31, y: 16 };
  const expected = bound(options({ cell: address, views: [v] }));
  assert.ok(expected.pixels > 0 && Number.isFinite(expected.pixels));
  let actual;
  try {
    actual = bound(options({ cell: address, views: [{ ...v, forward: { x: -Number.MAX_VALUE, y: 0, z: -Number.MAX_VALUE } }] }));
  } catch (error) {
    assert.ok(error instanceof RangeError);
    return;
  }
  assert.ok(actual.pixels >= expected.pixels * (1 - 1e-12), `overflowed normalization underbounds ${actual.pixels} versus ${expected.pixels}`);
});

test('unsampled relief spike is covered only by an honest entire-cell enclosure', () => {
  const address = { face: 'pz', level: 8, x: 128, y: 128 }, flat = makeMesh(address, 4);
  const ids = [...flat.indices.subarray(0, 3)];
  const target = unit([0, 1, 2].map(k => ids.reduce((s, i) => s + flat.directions[i][k] / 3, 0)));
  const field = (lat, lon) => {
    const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
    const d = [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
    return Math.hypot(...sub(d, target)) < 1e-6 ? 1000 : 0;
  };
  const m = makeMesh(address, 4, field);
  assert.ok(m.heights.every(h => h === 0), 'all actual mesh vertices miss the spike');
  const p = [0, 1, 2].map(k => ids.reduce((s, i) => s + world(m, i)[k] / 3, 0));
  const q = canonical(target, field), error = Math.hypot(...sub(p, q));
  const honest = bound(options({ cell: address, cells: 4, maximumHeight: 1000 }));
  const dishonest = bound(options({ cell: address, cells: 4 }));
  assert.ok(error > 999);
  assert.ok(error <= honest.positionErrorMeters);
  assert.ok(error > dishonest.positionErrorMeters, 'sample extrema cannot certify arbitrary relief');
});

test('stitched cube-face join pz/px uses matching endpoints and bounded actual triangles', () => {
  const coarse = makeMesh({ face: 'pz', level: 2, x: 3, y: 1 }, 4, () => 0, { maxU: true });
  const fine = [2, 3].map(y => makeMesh({ face: 'px', level: 3, x: 0, y }, 4));
  let matches = 0;
  for (let i = 0; i < coarse.directions.length; i++) for (const f of fine) {
    for (let j = 0; j < f.directions.length; j++) {
      if (Math.hypot(...sub(coarse.directions[i], f.directions[j])) > 1e-14) continue;
      matches++;
      assert.ok(Math.hypot(...sub(world(coarse, i), world(f, j))) <= coarse.maxPackingErrorMeters + f.maxPackingErrorMeters + 2e-8);
    }
  }
  assert.equal(matches, 10);
  for (const m of [coarse, ...fine]) checkSamples(m, bound(options({ cell: m.cell, cells: 4 })), [view()]);
});
