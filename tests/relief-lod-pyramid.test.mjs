import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReliefLodPyramid, sampleReliefLod } from '../engine/terrain/relief-lod-pyramid.mjs';

function grid(width, height, fn) {
  return { width, height, heights: Float32Array.from({ length: width * height },
    (_, i) => fn((i % width) / (width - 1), Math.floor(i / width) / (height - 1), i)) };
}

// Independent tensor-product interpolation, with explicit endpoint cells.
function oracleSample(level, u, v) {
  const heights = level.heights;
  const x = u * (level.width - 1), y = v * (level.height - 1);
  const ix = Math.min(Math.floor(x), level.width - 2);
  const iy = Math.min(Math.floor(y), level.height - 2);
  const a = x - ix, b = y - iy, at = (dx, dy) => heights[(iy + dy) * level.width + ix + dx];
  return (1 - a) * (1 - b) * at(0, 0) + a * (1 - b) * at(1, 0)
    + (1 - a) * b * at(0, 1) + a * b * at(1, 1);
}

function knots(a, b) {
  return [...new Set([...Array.from({ length: a }, (_, i) => i / (a - 1)),
    ...Array.from({ length: b }, (_, i) => i / (b - 1))])].sort((x, y) => x - y);
}

function residual(a, b) {
  a = { width: a.width, height: a.height, heights: a.heights };
  b = { width: b.width, height: b.height, heights: b.heights };
  let maximum = 0, boundary = 0;
  for (const v of knots(a.height, b.height)) for (const u of knots(a.width, b.width)) {
    const d = Math.abs(oracleSample(a, u, v) - oracleSample(b, u, v));
    maximum = Math.max(maximum, d);
    if (u === 0 || u === 1 || v === 0 || v === 1) boundary = Math.max(boundary, d);
  }
  return { maximum, boundary };
}

function close(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual), `${label}: nonfinite ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} vs ${expected} (tolerance ${tolerance})`);
}

function certifyCells(source, level) {
  const data = { width: level.width, height: level.height, heights: level.heights };
  const bounds = level.cellErrorBoundsM, nx = level.width - 1, ny = level.height - 1;
  assert.ok(bounds instanceof Float64Array);
  assert.equal(bounds.length, nx * ny);
  let maxAbs = 1;
  for (const h of source.heights) maxAbs = Math.max(maxAbs, Math.abs(h));
  const tolerance = 16 * Number.EPSILON * maxAbs;
  // Enumerate each CLOSED cell separately, rather than reproducing the producer's
  // scaled +/- epsilon incident-index assignment. Coarse edges are explicit.
  const localKnots = (count, lo, hi) => [lo, hi, ...Array.from({ length: count }, (_, i) => i / (count - 1))
    .filter(value => value > lo && value < hi)];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const bound = bounds[y * nx + x];
    let exact = 0;
    for (const v of localKnots(source.height, y / ny, (y + 1) / ny)) {
      for (const u of localKnots(source.width, x / nx, (x + 1) / nx)) {
        exact = Math.max(exact, Math.abs(oracleSample(source, u, v) - oracleSample(data, u, v)));
      }
    }
    assert.ok(Number.isFinite(bound) && bound >= 0);
    close(bound, exact + level.roundoffMarginM, tolerance, `cell ${x},${y} original-relative bound`);
    assert.ok(bound <= level.errorBoundM + tolerance);
    for (const fy of [0, .17, .5, .89, 1]) for (const fx of [0, .23, .5, .91, 1]) {
      const u = (x + fx) / nx, v = (y + fy) / ny;
      const error = Math.abs(oracleSample(source, u, v) - oracleSample(data, u, v));
      assert.ok(error <= bound + (level.roundoffMarginM ? 0 : tolerance),
        `cell ${x},${y} closed-cell dense error ${error} > ${bound}`);
    }
  }
}

function certify(source, options) {
  const saved = source.heights.slice(), levels = buildReliefLodPyramid(source, options);
  assert.ok(Object.isFrozen(levels));
  assert.ok(levels.length >= 1 && levels.length <= (options?.maxLevels ?? 16));
  assert.notEqual(levels[0].heights, source.heights);
  assert.deepEqual(levels[0].heights, saved);
  let maxAbs = 1;
  for (const value of saved) maxAbs = Math.max(maxAbs, Math.abs(value));
  const margin = 128 * Number.EPSILON * Math.max(source.width, source.height) * maxAbs;
  const tolerance = 16 * Number.EPSILON * maxAbs;
  let cumulative = 0, boundaryCumulative = 0;
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i];
    const data = { width: level.width, height: level.height, heights: level.heights };
    assert.equal(level.model, 'bilinear-f64-normalized-v1');
    assert.ok(level.heights instanceof Float32Array);
    assert.equal(level.heights.length, level.width * level.height);
    if (!i) {
      assert.equal(level.width, source.width); assert.equal(level.height, source.height);
      for (const key of ['errorBoundM', 'measuredResidualM', 'roundoffMarginM', 'boundaryErrorBoundM']) assert.equal(level[key], 0);
    } else {
      const previous = levels[i - 1];
      assert.equal(level.width, Math.ceil((previous.width - 1) / 2) + 1);
      assert.equal(level.height, Math.ceil((previous.height - 1) / 2) + 1);
      assert.notEqual(level.heights.buffer, previous.heights.buffer);
      for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) {
        assert.equal(data.heights[y * level.width + x],
          Math.fround(oracleSample(source, x / (level.width - 1), y / (level.height - 1))),
          `level ${i}: must resample original, not previous`);
      }
      const measured = residual(source, level);
      close(level.measuredResidualM, measured.maximum, tolerance, `level ${i} overlay residual`);
      close(level.roundoffMarginM, margin, margin * 1e-12, `level ${i} margin`);
      cumulative = Math.max(cumulative, measured.maximum + margin);
      boundaryCumulative = Math.max(boundaryCumulative, measured.boundary + margin);
      close(level.errorBoundM, cumulative, tolerance, `level ${i} cumulative certificate`);
      close(level.boundaryErrorBoundM, boundaryCumulative, tolerance, `level ${i} boundary certificate`);
    }
    for (let y = 0; y <= 40; y++) for (let x = 0; x <= 43; x++) {
      const u = x / 43, v = y / 40, value = sampleReliefLod(level, u, v);
      close(value, oracleSample(data, u, v), tolerance, `level ${i} sample`);
      assert.ok(Math.abs(value - oracleSample(source, u, v)) <= level.errorBoundM + (i ? 0 : tolerance),
        `level ${i} dense residual exceeds certificate`);
    }
    assert.ok(level.boundaryErrorBoundM <= level.errorBoundM);
    certifyCells(source, level);
    certifyHeightCells(source, level);
  }
  assert.deepEqual(source.heights, saved, 'construction/sampling must not mutate source');
  return levels;
}

function certifyHeightCells(source, level) {
  const coarse = { width: level.width, height: level.height, heights: level.heights };
  const bounds = level.cellHeightBoundsM, nx = level.width - 1, ny = level.height - 1;
  const padding = level.heightBoundsPaddingM;
  assert.ok(bounds instanceof Float64Array);
  assert.equal(bounds.length, 2 * nx * ny);
  assert.ok(Number.isFinite(padding) && padding > 0, 'including L0, height bounds need engineering padding');
  const insideKnots = (count, lo, hi) => [lo, hi, ...Array.from({ length: count }, (_, i) => i / (count - 1))
    .filter(t => t > lo && t < hi)];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const lo = bounds[2 * (y * nx + x)], hi = bounds[2 * (y * nx + x) + 1];
    assert.ok(Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi);
    let exactMin = Infinity, exactMax = -Infinity;
    // Closed cells independently include both incident edges, including nonnested knots.
    for (const v of insideKnots(source.height, y / ny, (y + 1) / ny)) {
      for (const u of insideKnots(source.width, x / nx, (x + 1) / nx)) {
        for (const field of [source, coarse]) {
          const h = oracleSample(field, u, v);
          exactMin = Math.min(exactMin, h); exactMax = Math.max(exactMax, h);
        }
      }
    }
    const tolerance = 32 * Number.EPSILON * Math.max(1, Math.abs(exactMin), Math.abs(exactMax));
    close(lo, exactMin - padding, tolerance, `height cell ${x},${y} min`);
    close(hi, exactMax + padding, tolerance, `height cell ${x},${y} max`);
    for (const fy of [0, .13, .5, .87, 1]) for (const fx of [0, .19, .5, .93, 1]) {
      for (const field of [source, coarse]) {
        const h = oracleSample(field, (x + fx) / nx, (y + fy) / ny);
        assert.ok(h >= lo && h <= hi, `height cell ${x},${y} excludes ${h}`);
      }
    }
  }
}

test('analytic planes and bilinear saddles preserve normalized coordinates/endpoints', () => {
  for (const fn of [(u, v) => 8 + 16 * u - 4 * v, (u, v) => 32 * (u - .5) * (v - .5)]) {
    const source = grid(17, 9, fn), levels = certify(source);
    for (const level of levels) for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [.125, .75]]) {
      close(sampleReliefLod(level, u, v), fn(u, v), 1e-12, 'analytic value');
    }
  }
});

test('high-frequency interior bump has positive residual and dense coverage', () => {
  const source = grid(33, 25, (u, v, i) => u === 0 || u === 1 || v === 0 || v === 1 ? 0
    : (i % 7 === 3 ? 150 : -40) * Math.sin(Math.PI * u) * Math.sin(Math.PI * v));
  const levels = certify(source);
  assert.ok(levels[1].measuredResidualM > 10);
  assert.ok(levels[1].boundaryErrorBoundM <= levels[1].roundoffMarginM * 1.000001);
});

test('nonnested even 602-like grid includes coarse knots and nonzero boundary error', () => {
  // 601 source intervals versus 301 next-level intervals are not nested.
  const source = grid(602, 6, (u, v, i) => ((i % 602) % 3 === 1 ? 900 : -120)
    + 35 * v + 10 * Math.sin(17 * u + 13 * v));
  const levels = certify(source);
  assert.equal(levels[1].width, 302); assert.equal(levels[1].height, 4);
  assert.ok(levels[1].boundaryErrorBoundM > 100);
  assert.ok(knots(602, 302).length > 602);
});

test('mixed overlay knots can exceed a source-knots-only residual estimate', () => {
  let state = 0x8badf00d, witness = false;
  for (let trial = 0; trial < 128 && !witness; trial++) {
    const source = grid(6, 6, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return (state % 2001) - 1000;
    });
    const [, published] = buildReliefLodPyramid(source, { maxLevels: 2 });
    const coarse = { width: published.width, height: published.height, heights: published.heights };
    let sourceOnly = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const u = x / (source.width - 1), v = y / (source.height - 1);
      sourceOnly = Math.max(sourceOnly, Math.abs(oracleSample(source, u, v) - oracleSample(coarse, u, v)));
    }
    const overlay = residual(source, coarse).maximum;
    if (overlay > sourceOnly + 1e-3) {
      witness = true;
      close(published.measuredResidualM, overlay, 1e-10, 'coarse-knot witness');
      assert.ok(published.errorBoundM >= overlay);
    }
  }
  assert.ok(witness, 'deterministic fixtures must expose a missing-coarse-knot underestimate');
});

test('original-relative resampling and cumulative maxima cannot use parent-only residuals', () => {
  let state = 0x12345678;
  const source = grid(30, 18, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state % 20001) / 10 - 1000;
  });
  const levels = certify(source);
  let parentDiffers = false, recursiveDiffers = false;
  for (let i = 2; i < levels.length; i++) {
    const level = levels[i], parent = levels[i - 1];
    parentDiffers ||= Math.abs(residual(parent, level).maximum - residual(source, level).maximum) > 1;
    for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) {
      recursiveDiffers ||= Math.fround(oracleSample(parent, x / (level.width - 1), y / (level.height - 1)))
        !== level.heights[y * level.width + x];
    }
    assert.ok(level.errorBoundM >= parent.errorBoundM);
    assert.ok(level.boundaryErrorBoundM >= parent.boundaryErrorBoundM);
  }
  assert.ok(parentDiffers, 'fixture must distinguish parent residual from original residual');
  assert.ok(recursiveDiffers, 'fixture must distinguish recursively filtered samples');
});

test('limits, degenerate final axes, source ownership and maxLevels', () => {
  assert.equal(certify(grid(2, 2, (u, v) => u - v)).length, 1);
  certify(grid(2, 19, (u, v) => u + Math.sin(v * 31)));
  certify(grid(1025, 2, (u, v) => -10000 + 20000 * u * v), { maxLevels: 2 });
  const source = grid(7, 4, (u, v) => u - v), levels = certify(source, { maxLevels: 1 });
  assert.equal(levels.length, 1);
  source.heights[0] = 123;
  assert.equal(levels[0].heights[0], 0);
  levels[0].heights[1] = 456;
  assert.notEqual(source.heights[1], 456);
});

test('published snapshots cannot mutate authoritative samples or certificates', () => {
  const source = grid(10, 8, (u, v) => 90 * u * v - 30 * u + 7 * v);
  const levels = buildReliefLodPyramid(source);
  const before = levels.map(level => ({ samples: [[0, 0], [.31, .67], [1, 1]]
    .map(([u, v]) => sampleReliefLod(level, u, v)),
  certificate: [level.errorBoundM, level.measuredResidualM, level.roundoffMarginM, level.boundaryErrorBoundM],
  heights: level.heights, cells: level.cellErrorBoundsM }));
  source.heights.fill(NaN);
  levels.forEach((level, i) => {
    assert.ok(Object.isFrozen(level));
    const snapshot = level.heights;
    assert.notEqual(snapshot.buffer, level.heights.buffer);
    snapshot.fill(Infinity);
    level.heights.fill(-999999);
    const cells = level.cellErrorBoundsM;
    assert.notEqual(cells.buffer, level.cellErrorBoundsM.buffer);
    cells.fill(NaN);
    level.cellErrorBoundsM.fill(-Infinity);
    assert.deepEqual(level.cellErrorBoundsM, before[i].cells);
    assert.deepEqual(level.heights, before[i].heights);
    assert.deepEqual([[0, 0], [.31, .67], [1, 1]].map(([u, v]) => sampleReliefLod(level, u, v)), before[i].samples);
    assert.deepEqual([level.errorBoundM, level.measuredResidualM, level.roundoffMarginM, level.boundaryErrorBoundM], before[i].certificate);
  });
});

test('localized spike leaves remote flat cells at guard despite large global error', () => {
  const source = grid(18, 14, (_u, _v, i) => i === 3 * 18 + 3 ? 1200 : 0);
  const levels = certify(source, { maxLevels: 3 });
  for (const level of levels.slice(1)) {
    assert.ok(level.errorBoundM > 100);
    const bounds = level.cellErrorBoundsM;
    assert.equal(bounds.at(-1), level.roundoffMarginM);
    assert.ok(bounds.some(value => value > 100));
  }
});

test('nonnested coarse edges and vertices certify every incident closed cell', () => {
  const source = grid(10, 8, (u, v, i) => (i % 4 === 1 ? 1500 : -731) + 19 * u * v);
  const levels = certify(source);
  assert.equal(levels[1].width, 6);
  assert.equal(levels[1].height, 5);
  // certifyCells checks both sides of all edges and all four cells at vertices.
  assert.ok(levels[1].cellErrorBoundsM.some(value => value > 500));
});

test('plain grids sample independently without published-level identity', () => {
  const plain = grid(6, 4, (u, v) => 2 + 7 * u - 9 * v + 11 * u * v);
  for (const [u, v] of [[0, 0], [1, 1], [0, .3], [.41, 1], [.27, .63]]) {
    close(sampleReliefLod(plain, u, v), oracleSample(plain, u, v), 1e-13, 'plain grid');
  }
  plain.heights.fill(17);
  assert.equal(sampleReliefLod(plain, .27, .63), 17);
});

test('height envelopes include unsampled source peaks and defend ownership at every level', () => {
  const source = grid(10, 8, (_u, _v, i) => i === 22 ? 9000 : i === 57 ? -7000 : 13);
  const original = { ...source, heights: source.heights.slice() };
  const levels = buildReliefLodPyramid(source);
  const saved = levels.map(level => level.cellHeightBoundsM);
  source.heights.fill(NaN);
  levels.forEach((level, i) => {
    certifyHeightCells(original, level);
    assert.notEqual(level.cellHeightBoundsM.buffer, level.cellHeightBoundsM.buffer);
    level.cellHeightBoundsM.fill(NaN);
    saved[i].fill(Infinity);
    assert.ok(level.cellHeightBoundsM.every(Number.isFinite));
    assert.throws(() => { level.heightBoundsPaddingM = 0; }, TypeError);
    certifyHeightCells(original, level);
  });
  const final = levels.at(-1);
  assert.ok(final.cellHeightBoundsM[0] < -7000);
  assert.ok(final.cellHeightBoundsM[1] > 9000);
  assert.ok(Math.max(...final.heights) < 9000, 'fixture needs a peak absent from coarse samples');
});

test('invalid dimensions, data, options and normalized sample coordinates reject', () => {
  const valid = grid(3, 4, () => 0);
  for (const dimension of [undefined, null, NaN, Infinity, -1, 0, 1, 2.5, 1026, '3']) {
    assert.throws(() => buildReliefLodPyramid({ ...valid, width: dimension }));
    assert.throws(() => buildReliefLodPyramid({ ...valid, height: dimension }));
  }
  for (const heights of [null, [], new Float64Array(12), new Float32Array(11), new Float32Array(13),
    Float32Array.from({ length: 12 }, (_, i) => i ? 0 : NaN),
    Float32Array.from({ length: 12 }, (_, i) => i ? 0 : Infinity),
    Float32Array.from({ length: 12 }, (_, i) => i ? 0 : -Infinity)]) {
    assert.throws(() => buildReliefLodPyramid({ ...valid, heights }));
  }
  for (const maxLevels of [null, NaN, Infinity, 0, -1, 1.5, 17, '2']) {
    assert.throws(() => buildReliefLodPyramid(valid, { maxLevels }));
  }
  const [level] = buildReliefLodPyramid(valid);
  for (const coordinate of [-Number.EPSILON, 1 + Number.EPSILON, NaN, Infinity, -Infinity, undefined, null, '0']) {
    assert.throws(() => sampleReliefLod(level, coordinate, .5));
    assert.throws(() => sampleReliefLod(level, .5, coordinate));
  }
});
