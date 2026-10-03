import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeGeometricVolumeField,
  calibrateGeometricVolumeRecords,
} from '../native/tools/calibrate-liquid-geometric-volume.mjs';
import { calibrateLiquidSurfaceVolume } from '../engine/water/volume-calibration.mjs';

function latticeQueries(min, step, dimensions) {
  const [nx, ny, nz] = dimensions;
  const queries = [];
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        queries.push(
          Math.fround(min[0] + Math.fround(step[0] * x)),
          Math.fround(min[1] + Math.fround(step[1] * y)),
          Math.fround(min[2] + Math.fround(step[2] * z)),
          1,
        );
      }
    }
  }
  return queries;
}

function makePair({
  name = 'tiny-volume',
  min = [0, 0, 0],
  step = [1, 1, 1],
  dimensions = [2, 2, 2],
  targetVolumeM3 = 1,
  particleCount = 1,
  scalars = null,
} = {}) {
  const queryCount = dimensions[0] * dimensions[1] * dimensions[2];
  const queries = latticeQueries(min, step, dimensions);
  const actual = new Array(queryCount * 4).fill(0);
  if (scalars) {
    for (let i = 0; i < queryCount; i++) actual[i * 4] = scalars[i] ?? 0;
  }
  return {
    fixture: {
      name,
      queries,
      particles: Array.from({ length: particleCount * 4 }, (_, i) => (i % 4 === 3 ? 1 : 0)),
      uniformWords: [queryCount, particleCount, 8192, 0, 0, 0, 0, 0],
      volumeGrid: { min: [...min], step: [...step], dimensions: [...dimensions], targetVolumeM3 },
    },
    result: {
      name,
      actual,
      status: [0, queryCount, queryCount * particleCount, 0],
    },
  };
}

test('valid volume-grid pair builds dense header and active vec4 nodes', () => {
  const { fixture, result } = makePair({
    min: [Math.fround(-0.007), Math.fround(-0.007), Math.fround(-0.007)],
    step: [Math.fround(0.001), Math.fround(0.001), Math.fround(0.001)],
    dimensions: [3, 2, 2],
    scalars: Array.from({ length: 12 }, (_, i) => i + 0.25),
  });
  const field = makeGeometricVolumeField(fixture, result);
  assert.ok(field instanceof Float32Array);
  assert.equal(field.length, 32 + 12 * 4);
  assert.deepEqual([...field.slice(0, 6)], [1, 1, 3, 2, 2, 0]);
  assert.deepEqual([...field.slice(8, 11)], fixture.volumeGrid.min);
  assert.deepEqual([...field.slice(12, 15)], fixture.volumeGrid.step);
  assert.ok([...field.slice(6, 8), ...field.slice(11, 12), ...field.slice(15, 32)].every(v => Object.is(v, 0)));
  assert.deepEqual([...field.slice(32, 32 + 12 * 4)], result.actual);
});

test('non-volume fixtures are skipped after bounded batch validation', () => {
  const volume = makePair({ name: 'volume-a' });
  const reports = calibrateGeometricVolumeRecords(
    [{ name: 'skip-me', queries: [0, 0, 0, 1], uniformWords: [1, 1, 1, 0] }, volume.fixture],
    [{ name: 'unrelated', actual: [0, 0, 0, 1], status: [0, 1, 1, 0] }, volume.result],
    { relativeTolerance: 0.02, oracle: { maxRefinements: 1, maxFrontier: 8, maxDepth: 1 }, maxIterations: 1 },
  );
  assert.equal(reports.length, 1);
  assert.equal(reports[0].name, 'volume-a');
  assert.equal(typeof reports[0].accepted, 'boolean');
  assert.ok('lowerVolumeM3' in reports[0] && 'upperVolumeM3' in reports[0]);
});

test('mismatched query lattice, status counters and names reject before field copy', () => {
  const good = makePair();
  const badQuery = structuredClone(good);
  badQuery.fixture.queries[0] = Math.fround(badQuery.fixture.queries[0] + 1);
  assert.throws(() => makeGeometricVolumeField(badQuery.fixture, badQuery.result), /split-f32|query positions/);

  const badStatus = structuredClone(good);
  badStatus.result.status[1] = good.result.status[1] + 1;
  assert.throws(() => makeGeometricVolumeField(badStatus.fixture, badStatus.result), /status\[1\]/);

  const badProduct = structuredClone(good);
  badProduct.result.status[2] = 0;
  assert.throws(() => makeGeometricVolumeField(badProduct.fixture, badProduct.result), /status\[2\]/);

  const renamed = structuredClone(good);
  renamed.result.name = 'other';
  assert.throws(() => makeGeometricVolumeField(renamed.fixture, renamed.result), /name/);
});

test('nulls, holes and oversized arrays reject before unbounded work', () => {
  const good = makePair();
  const withNull = structuredClone(good);
  withNull.result.actual[2] = null;
  assert.throws(() => makeGeometricVolumeField(withNull.fixture, withNull.result), TypeError);

  const holes = structuredClone(good);
  delete holes.fixture.queries[3];
  assert.throws(() => makeGeometricVolumeField(holes.fixture, holes.result), /holes|nulls/);

  const statusHoles = structuredClone(good);
  delete statusHoles.result.status[2];
  assert.throws(() => makeGeometricVolumeField(statusHoles.fixture, statusHoles.result), /holes|nulls/);

  const oversized = new Array(4096 * 4 + 33);
  Object.defineProperty(oversized, 0, {
    get() { throw new Error('oversized data was scanned'); },
  });
  assert.throws(() => makeGeometricVolumeField(good.fixture, { ...good.result, actual: oversized }), RangeError);

  assert.throws(() => calibrateGeometricVolumeRecords(new Array(129).fill(good.fixture), [good.result]), RangeError);
});

test('invalid volumeGrid extents and relative tolerance reject', () => {
  const good = makePair();
  for (const dimensions of [[1, 2, 2], [2, 2, 65], [2.5, 2, 2]]) {
    const bad = structuredClone(good);
    bad.fixture.volumeGrid.dimensions = dimensions;
    bad.fixture.uniformWords[0] = Math.floor(dimensions[0]) * Math.floor(dimensions[1]) * Math.floor(dimensions[2]);
    assert.throws(() => makeGeometricVolumeField(bad.fixture, bad.result), RangeError);
  }
  const collapsed = structuredClone(good);
  collapsed.fixture.volumeGrid.step = [0, 1, 1];
  assert.throws(() => makeGeometricVolumeField(collapsed.fixture, collapsed.result), RangeError);

  const missing = makePair({ name: 'needs-result' });
  assert.throws(() => calibrateGeometricVolumeRecords([missing.fixture], []), /missing/);
  assert.throws(() => calibrateGeometricVolumeRecords([good.fixture], [good.result], {
    relativeTolerance: 1,
  }), RangeError);
  assert.throws(() => calibrateGeometricVolumeRecords([good.fixture], [good.result], {
    relativeTolerance: 0,
  }), RangeError);
  assert.throws(() => calibrateGeometricVolumeRecords([good.fixture], [good.result], {
    oracle: { invent: true },
  }), /oracle/);
});

test('main calibrator remains importable and agrees on a cheap zero field', () => {
  const { fixture, result } = makePair({ targetVolumeM3: 1 });
  const field = makeGeometricVolumeField(fixture, result);
  const direct = calibrateLiquidSurfaceVolume(field, {
    targetVolumeM3: 1,
    absoluteToleranceM3: 0.02,
    maxIterations: 1,
    oracle: { maxRefinements: 1, maxFrontier: 8, maxDepth: 1 },
  });
  const [viaCli] = calibrateGeometricVolumeRecords([fixture], [result], {
    relativeTolerance: 0.02,
    maxIterations: 1,
    oracle: { maxRefinements: 1, maxFrontier: 8, maxDepth: 1 },
  });
  assert.equal(direct.accepted, false);
  assert.equal(direct.reason, 'no-closed-surface');
  assert.equal(viaCli.accepted, direct.accepted);
  assert.equal(viaCli.reason, direct.reason);
  assert.equal(viaCli.evaluations, direct.evaluations);
});

test('unrounded grid metadata or field scalars cannot silently change the GPU lattice', () => {
  const good = makePair();
  const raw = structuredClone(good); raw.fixture.volumeGrid.min[0] = .0000001;
  assert.throws(() => makeGeometricVolumeField(raw.fixture, raw.result), /canonical f32/);
  const scalar = structuredClone(good); scalar.result.actual[0] = .0000001;
  assert.throws(() => makeGeometricVolumeField(scalar.fixture, scalar.result), /canonical.*f32/);
  assert.throws(() => calibrateGeometricVolumeRecords([good.fixture, good.fixture], [good.result]), /duplicate.*fixture/);
});
