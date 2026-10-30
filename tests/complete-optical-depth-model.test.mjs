import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createOpticalDepthModel, exteriorCoordinates, exteriorQuery, exteriorDepth, buildOpticalDepthTable,
  sampleCompleteOpticalDepth, referenceCompleteOpticalDepth } from '../tools/candidates/complete-optical-depth-model.mjs';

const EARTH = { radius: 6371000, thickness: 100000, scaleHeight: 8500 };
const model = createOpticalDepthModel(EARTH), table = buildOpticalDepthTable(model);
const horizon = (m, h) => -Math.sqrt(h * (2 * m.radius + h)) / (m.radius + h);
const betaValues = [1e-6, 3e-6, 1e-5, 3e-5, 1e-4];
function peakBeta(a, b, upper = 1e-4) {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo === hi) return 1e-6;
  if (lo === 0) return upper;
  const delta = hi - lo;
  const logarithm = delta < lo / 2 ? Math.log1p(delta / lo) : Math.log(hi) - Math.log(lo);
  return Math.max(1e-6, Math.min(upper, logarithm / delta));
}

test('immutable f32 model key includes version/mapping, model, dimensions and quadrature only', () => {
  assert.ok(Object.isFrozen(model)); assert.equal(model.version, 3);
  assert.equal(model.mapping, 'distance-horizon-v1');
  assert.equal(model.width, 256); assert.equal(model.height, 128); assert.equal(model.samples, 128);
  assert.equal(table.length, 256 * 128); assert.equal(table.byteLength, 128 * 1024); assert.equal(table.modelKey, model.key);
  assert.throws(() => { model.radius = 1; }, TypeError);
  assert.throws(() => { table.modelKey = 'stale'; }, TypeError);
  const rounded = createOpticalDepthModel({ ...EARTH, radius: EARTH.radius + .1, camera: [1, 2, 3], sun: [0, 1, 0] });
  assert.equal(rounded.radius, Math.fround(EARTH.radius + .1)); assert.equal(rounded.key, model.key);
  assert.equal(sampleCompleteOpticalDepth(rounded, table, 0, 1), sampleCompleteOpticalDepth(model, table, 0, 1));
  for (const change of [{ radius: EARTH.radius + 1 }, { thickness: 90000 }, { scaleHeight: 8000 },
    { samples: 129 }, { width: 255 }, { height: 127 }]) assert.notEqual(createOpticalDepthModel({ ...EARTH, ...change }).key, model.key);
  assert.ok(model.key.startsWith('od-v3:')); assert.ok(model.key.includes('distance-horizon-v1'));
});

test('finite/positive/f32 and bounded integer validation rejects poison; complete queries reject invalid radii/cosines', () => {
  for (const name of ['radius', 'thickness', 'scaleHeight']) for (const value of [0, -1, NaN, Infinity, -Infinity, '1', null, 1e-100, 1e100]) {
    assert.throws(() => createOpticalDepthModel({ ...EARTH, [name]: value }), RangeError);
  }
  for (const name of ['width', 'height']) for (const value of [0, 1, 2.5, 1025, NaN, '256']) {
    assert.throws(() => createOpticalDepthModel({ ...EARTH, [name]: value }), RangeError);
  }
  for (const value of [0, -1, 1.5, 1025, NaN, '128']) assert.throws(() => createOpticalDepthModel({ ...EARTH, samples: value }), RangeError);
  assert.equal(createOpticalDepthModel({ ...EARTH, width: 1024, height: 1024, samples: 1024 }).samples, 1024);
  assert.throws(() => createOpticalDepthModel({ radius: 2e38, thickness: 1e38, scaleHeight: 1000 }), /diameter overflow/);
  assert.throws(() => createOpticalDepthModel({ radius: 5e18, thickness: 5e18, scaleHeight: 1000 }), /squared diameter overflow/);
  const boundary = new Float32Array(new Uint32Array([0x5effffff, 0x5f000000]).buffer);
  const lastSafe = createOpticalDepthModel({ radius: boundary[0] / 2, thickness: boundary[0] / 2, scaleHeight: 1000 });
  assert.equal(lastSafe.radius + lastSafe.thickness, boundary[0]);
  assert.ok(Number.isFinite(Math.fround(4 * boundary[0] ** 2)));
  assert.throws(() => createOpticalDepthModel({ radius: boundary[1] / 2, thickness: boundary[1] / 2, scaleHeight: 1000 }), /squared diameter overflow/);
  for (const [h, mu] of [[-model.radius - 1, 0], [NaN, 0], [Infinity, 0], [0, NaN], [0, -1.01], [0, 1.01]]) {
    assert.throws(() => sampleCompleteOpticalDepth(model, table, h, mu), RangeError);
    assert.throws(() => referenceCompleteOpticalDepth(model, h, mu), RangeError);
  }
  assert.throws(() => exteriorCoordinates(model, -1, 0), /exterior/);
  assert.throws(() => exteriorCoordinates(model, model.thickness + 1, 0), /exterior/);
  assert.throws(() => exteriorCoordinates(model, 100, horizon(model, 100) - .001), /exterior/);
  assert.throws(() => buildOpticalDepthTable({ ...model }), /createOpticalDepthModel/);
  for (const samples of [0, 1.5, 65537]) {
    assert.throws(() => exteriorDepth(model, 0, 1, samples), /samples/);
    assert.throws(() => referenceCompleteOpticalDepth(model, 0, 1, samples), /samples/);
  }
});

test('distance-to-top/horizon mapping round-trips interior and reverses zenith/horizon endpoints, including top outward aliases', () => {
  for (const u of [0, .001, .03, .2, .7, 1]) for (const v of [0, .001, .03, .2, .7, 1]) {
    const q = exteriorQuery(model, u, v), p = exteriorCoordinates(model, q.h, q.mu);
    assert.ok(Math.abs(p[0] - u) < 2e-11); assert.ok(Math.abs(p[1] - v) < 2e-14);
    assert.ok(q.mu >= horizon(model, q.h) && q.mu <= 1);
  }
  for (const v of [0, .001, .2, .7, 1]) {
    const zenith = exteriorQuery(model, 0, v), tangent = exteriorQuery(model, 1, v);
    assert.equal(zenith.mu, 1);
    assert.ok(Math.abs(tangent.mu - horizon(model, tangent.h)) < 1e-14);
  }
  for (const mu of [0, 1e-10, .1, .9, 1]) assert.deepEqual(exteriorCoordinates(model, model.thickness, mu), [0, 1]);
  assert.deepEqual(exteriorQuery(model, 0, 1), { h: model.thickness, mu: 1 }, 'top outward inverse is intentionally nonunique');
  for (const pair of [[-1, 0], [0, 2], [NaN, 1]]) assert.throws(() => exteriorQuery(model, ...pair), /coordinates/);
  assert.equal(exteriorDepth(model, model.thickness, 1), 0);
  const verticalExact = model.scaleHeight * (1 - Math.exp(-model.thickness / model.scaleHeight));
  assert.ok(Math.abs(exteriorDepth(model, 0, 1, 16384) - verticalExact) < .001);
});

test('rationalized span, distance offset and decode numerator preserve small-body and thin-atmosphere mapping', () => {
  for (const parameters of [{ radius: 1e-9, thickness: 1e8, scaleHeight: 1e6 },
    { radius: 1e8, thickness: 1e-8, scaleHeight: 1 }]) {
    const m = createOpticalDepthModel(parameters);
    for (const v of [0, .2, 1]) for (const u of [0, .001, .25, .75, 1]) {
      const q = exteriorQuery(m, u, v), p = exteriorCoordinates(m, q.h, q.mu);
      assert.ok(Number.isFinite(q.mu)); assert.ok(Math.abs(p[0] - u) < 2e-10, JSON.stringify({ parameters, u, v, q, p }));
      assert.ok(Math.abs(p[1] - v) < 2e-14);
    }
  }
  const small = createOpticalDepthModel({ radius: 1e-9, thickness: 1e8, scaleHeight: 1e6 });
  const rhoTop = Math.sqrt(small.thickness * (2 * small.radius + small.thickness));
  assert.equal(rhoTop - small.thickness, 0, 'subtractive span loses the small body entirely');
  assert.ok(2 * small.radius * small.thickness / (rhoTop + small.thickness) > 0);
});

test('interior, ground crossing and vacuum clipping use nonnegative continuous decomposition, including center and far radial origins', () => {
  const vertical = sampleCompleteOpticalDepth(model, table, 0, 1);
  for (const mu of [-1, -.5, 0, .5, 1]) assert.equal(sampleCompleteOpticalDepth(model, table, -model.radius, mu), model.radius + vertical);
  assert.equal(sampleCompleteOpticalDepth(model, table, 0, -1), 2 * model.radius + vertical);
  assert.ok(Math.abs(sampleCompleteOpticalDepth(model, table, -100, 1) - (100 + vertical)) < 1e-9);
  for (const h of [model.thickness + 1, 1e8, 1e100]) {
    for (const mu of [0, .5, 1]) assert.equal(sampleCompleteOpticalDepth(model, table, h, mu), 0);
    assert.equal(sampleCompleteOpticalDepth(model, table, h, -1), sampleCompleteOpticalDepth(model, table, model.thickness, -1));
  }
  for (const mu of [0, .5, 1]) assert.equal(sampleCompleteOpticalDepth(model, table, model.thickness, mu), 0);
  for (const h of [0, 1, 100, 8500, model.thickness]) {
    const edge = horizon(model, h), eps = 1e-10;
    const a = sampleCompleteOpticalDepth(model, table, h, Math.max(-1, edge - eps));
    const b = sampleCompleteOpticalDepth(model, table, h, Math.min(1, edge + eps));
    assert.ok(Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0);
    assert.ok(Math.abs(Math.exp(-1e-5 * a) - Math.exp(-1e-5 * b)) <= .003, 'horizon branch seam');
  }
  const tiny = sampleCompleteOpticalDepth(model, table, -1e-6, 1);
  assert.ok(Math.abs(tiny - vertical - 1e-6) < 1e-8, 'stable shallow interior exit');
});

test('zero, altered and stale tables cannot silently pass, while returned arrays are independently owned', () => {
  const small = createOpticalDepthModel({ ...EARTH, width: 8, height: 4, samples: 16 });
  const a = buildOpticalDepthTable(small), b = buildOpticalDepthTable(small);
  assert.notEqual(a.buffer, b.buffer); assert.deepEqual(a, b);
  a.fill(0);
  assert.throws(() => sampleCompleteOpticalDepth(small, a, 0, 1), /integrity/);
  const wrong = createOpticalDepthModel({ ...EARTH, radius: EARTH.radius + 1, width: 8, height: 4, samples: 16 });
  assert.throws(() => sampleCompleteOpticalDepth(wrong, b, 0, 1), /stale/);
  assert.throws(() => sampleCompleteOpticalDepth(small, new Float32Array(b), 0, 1), /Missing/);
  b[0] = NaN;
  assert.throws(() => sampleCompleteOpticalDepth(small, b, 0, 1), /integrity/);
  const withInterior = Math.exp(-1e-6 * sampleCompleteOpticalDepth(model, table, -model.radius, 1));
  const omittedInterior = Math.exp(-1e-6 * sampleCompleteOpticalDepth(model, table, 0, 1));
  assert.ok(Math.abs(withInterior - omittedInterior) > .003, 'interior-omission control is sensitive');
});

test('complete table transmission versus independent 16k direct ray integral stays within the initial .003 target', t => {
  let maximum = { error: 0 }, checks = 0;
  const models = [[model, table], (() => {
    const m = createOpticalDepthModel({ radius: 1737400, thickness: 20000, scaleHeight: 4000 });
    return [m, buildOpticalDepthTable(m)];
  })()];
  for (const [m, data] of models) {
    const queries = [];
    const heights = [-m.radius, -m.radius / 2, -12000, -100, -1e-6, 0, 1e-6, 1, 100, 1000,
      m.scaleHeight, m.thickness / 2, m.thickness - 1e-6, m.thickness, m.thickness + 1e-6, 2 * m.thickness, 10 * m.thickness, 1e8];
    for (const h of heights) {
      for (const mu of [-1, -.999, -.5, -.01, -1e-8, 0, 1e-8, .05, .5, .999, 1]) queries.push([h, mu]);
      if (h >= 0) {
        const edge = horizon(m, h);
        for (const offset of [-1e-7, -1e-10, 0, 1e-10, 1e-7]) queries.push([h, Math.min(1, Math.max(-1, edge + offset))]);
      }
      if (h > m.thickness) {
        const r = m.radius + h, outer = m.radius + m.thickness;
        const edge = -Math.sqrt((r - outer) * (r + outer)) / r;
        for (const offset of [-1e-10, 0, 1e-10]) queries.push([h, Math.min(1, Math.max(-1, edge + offset))]);
      }
    }
    for (let y = 0; y <= 16; y++) for (let x = 0; x <= 32; x++) {
      const q = exteriorQuery(m, (x + .37) / 33, (y + .41) / 17);
      queries.push([q.h, q.mu]);
    }
    for (const [h, mu] of queries) {
      const depth = sampleCompleteOpticalDepth(m, data, h, mu), reference = referenceCompleteOpticalDepth(m, h, mu);
      assert.ok(Number.isFinite(depth) && depth >= 0);
      // The analytic extremum plus endpoints bounds the entire beta interval,
      // not just the five representative coefficient values.
      for (const beta of [...betaValues, peakBeta(depth, reference)]) {
        const error = Math.abs(Math.exp(-beta * depth) - Math.exp(-beta * reference));
        if (error > maximum.error) maximum = { error, radius: m.radius, h, mu, beta, depth, reference };
        checks++;
      }
    }
  }
  t.diagnostic(JSON.stringify({ checks, maximum }));
  assert.ok(maximum.error <= .003, JSON.stringify(maximum));
});

test('under-resolved interpolation fails the same .003 budget instead of silently widening it', () => {
  const coarse = createOpticalDepthModel({ ...EARTH, width: 2, height: 2 });
  const data = buildOpticalDepthTable(coarse), h = coarse.thickness / 2, mu = 0;
  const a = sampleCompleteOpticalDepth(coarse, data, h, mu), b = referenceCompleteOpticalDepth(coarse, h, mu);
  const beta = peakBeta(a, b);
  assert.ok(Math.abs(Math.exp(-beta * a) - Math.exp(-beta * b)) > .003);
  assert.ok(Math.abs(referenceCompleteOpticalDepth(model, model.thickness, -1e-8)
    - 2 * (model.radius + model.thickness) * 1e-8 * Math.exp(-model.thickness / model.scaleHeight)) < 1e-8,
  'tiny inward outer-boundary chord remains represented in the independent reference');
});

test('Moon top near-zero paths keep the .003 transmission budget through beta=.001, without boundary-halo approximation', t => {
  const moon = createOpticalDepthModel({ radius: 1737400, thickness: 20000, scaleHeight: 4000 });
  const data = buildOpticalDepthTable(moon);
  let maximum = { error: 0 };
  for (const offset of [-1, -.001, -1e-6, 0, 1e-6, .001, 1]) {
    const h = moon.thickness + offset;
    for (const mu of [-.01, -.001, -.0001, -1e-6, -1e-8, -1e-10, 0, 1e-10, 1e-6, .1, 1]) {
      const depth = sampleCompleteOpticalDepth(moon, data, h, mu), reference = referenceCompleteOpticalDepth(moon, h, mu);
      for (const beta of [1e-6, 1e-5, 1e-4, .001, peakBeta(depth, reference, .001)]) {
        const error = Math.abs(Math.exp(-beta * depth) - Math.exp(-beta * reference));
        if (error > maximum.error) maximum = { error, h, mu, beta, depth, reference };
      }
    }
  }
  const oldHaloCase = { depth: sampleCompleteOpticalDepth(moon, data, moon.thickness, -1e-8),
    reference: referenceCompleteOpticalDepth(moon, moon.thickness, -1e-8) };
  assert.ok(oldHaloCase.depth < .001, 'old ~13m interpolation halo must be gone');
  assert.ok(maximum.error <= .003, JSON.stringify(maximum));
  t.diagnostic(JSON.stringify({ moonTopMaximum: maximum, oldHaloCase }));
});

test('reference is a direct clipped-ray midpoint integral, independent of LUT and analytic interior decomposition', () => {
  const source = readFileSync(new URL('../tools/candidates/complete-optical-depth-model.mjs', import.meta.url), 'utf8');
  const ref = source.slice(source.indexOf('export function referenceCompleteOpticalDepth'));
  assert.doesNotMatch(ref, /insideShell\(|lookup\(|exteriorDepth\(|checkTable\(/);
  assert.match(ref, /Math.hypot\(impact, axial\) - model.radius/);
  assert.match(ref, /Math.exp\(-Math.max\(altitude, 0\) \/ model.scaleHeight\)/);
  assert.doesNotMatch(source, /node:|\bfetch\(|\bGPUDevice\b/);
});
