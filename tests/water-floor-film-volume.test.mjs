import test from 'node:test';
import assert from 'node:assert/strict';
import {
  publishFloorFilmVolume,
  FLOOR_FILM_OWNER,
  FLOOR_FILM_MAX_SAMPLES,
} from '../engine/water/floor-film-volume.mjs';

const f32 = Math.fround;
const cellSizeM = f32(0.008);
const areaM2 = cellSizeM * cellSizeM;

function sample(id, x, z, volumeM3, owner = FLOOR_FILM_OWNER.COARSE) {
  return { id, x: f32(x), z: f32(z), volumeM3, owner };
}

function publish(samples, options = {}) {
  return publishFloorFilmVolume({
    samples,
    cellSizeM,
    maxCells: options.maxCells ?? 64,
    floorY: options.floorY ?? 0,
    priorPublication: options.priorPublication ?? null,
  });
}

test('single authorized sample publishes one sparse cell with conserved thickness', () => {
  const volumeM3 = 8e-9;
  const prior = Object.freeze({ marker: 'prior' });
  const result = publish([sample('a', 0.001, 0.002, volumeM3)], { priorPublication: prior });
  assert.equal(result.ok, true);
  assert.equal(result.reason, null);
  assert.notEqual(result.publication, prior);
  assert.equal(result.publication.cellCount, 1);
  assert.equal(result.publication.sampleCount, 1);
  assert.equal(result.publication.admittedVolumeM3, volumeM3);
  const cell = result.publication.cells[0];
  assert.equal(cell.ix, 0);
  assert.equal(cell.iz, 0);
  assert.equal(cell.volumeM3, volumeM3);
  assert.equal(cell.areaM2, areaM2);
  assert.equal(cell.thicknessM, volumeM3 / areaM2);
  assert.equal(cell.areaM2 * cell.thicknessM, cell.volumeM3);
  assert.deepEqual([...cell.sampleIds], ['a']);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.publication));
  assert.ok(Object.isFrozen(result.publication.cells));
  assert.ok(Object.isFrozen(cell));
});

test('merged same-cell samples accumulate volume deterministically by stable id', () => {
  const samples = [
    sample('b', 0.001, 0.001, 2e-9),
    sample('a', 0.003, 0.002, 3e-9),
    sample('c', 0.006, 0.004, 5e-9),
  ];
  const forward = publish(samples);
  const reverse = publish([...samples].reverse());
  assert.equal(forward.ok, true);
  assert.equal(reverse.ok, true);
  assert.equal(forward.publication.cellCount, 1);
  assert.equal(forward.publication.admittedVolumeM3, 1e-8);
  assert.deepEqual(
    forward.publication.cells[0].sampleIds,
    reverse.publication.cells[0].sampleIds,
  );
  assert.deepEqual([...forward.publication.cells[0].sampleIds], ['a', 'b', 'c']);
  assert.equal(forward.publication.cells[0].volumeM3, 1e-8);
  assert.equal(
    forward.publication.cells[0].areaM2 * forward.publication.cells[0].thicknessM,
    forward.publication.cells[0].volumeM3,
  );
});

test('far-apart samples allocate sparse cells without filling the empty AABB', () => {
  const volumes = [0.000000001, 0.000000002];
  const result = publish([
    sample(1, -2.0, -2.0, volumes[0]),
    sample(2, 2.0, 2.0, volumes[1]),
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.publication.cellCount, 2);
  const spanX = result.publication.cells[1].ix - result.publication.cells[0].ix;
  const spanZ = result.publication.cells[1].iz - result.publication.cells[0].iz;
  assert.ok(spanX * spanZ > 4, 'AABB cell product would exceed occupied sparse count');
  const expected = volumes[0] + volumes[1];
  assert.equal(result.publication.admittedVolumeM3, expected);
  const recovered = result.publication.cells
    .reduce((sum, cell) => sum + cell.areaM2 * cell.thicknessM, 0);
  assert.ok(
    Math.abs(recovered - expected) <= Math.max(1e-18, 8 * Number.EPSILON * Math.abs(expected)),
  );
  for (const cell of result.publication.cells) {
    assert.equal(cell.areaM2 * cell.thicknessM, cell.volumeM3);
  }
});

test('missing owner rejects and preserves the prior publication by pure result', () => {
  const prior = Object.freeze({ cellCount: 7, admittedVolumeM3: 42 });
  const result = publishFloorFilmVolume({
    samples: [{ id: 'x', x: 0, z: 0, volumeM3: 1e-9 }],
    cellSizeM,
    maxCells: 8,
    priorPublication: prior,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing-owner');
  assert.equal(result.publication, prior);
});

test('cap/coarse double-count ownership rejects without silent clipping', () => {
  const prior = Object.freeze({ marker: 'keep' });
  for (const bad of [
    { id: 'd', x: 0, z: 0, volumeM3: 1e-9, owner: 'cap|coarse' },
    { id: 'd', x: 0, z: 0, volumeM3: 1e-9, owner: ['cap', 'coarse'] },
    { id: 'd', x: 0, z: 0, volumeM3: 1e-9, owner: { cap: true, coarse: true } },
    { id: 'd', x: 0, z: 0, volumeM3: 1e-9, owner: FLOOR_FILM_OWNER.CAP, cap: true, coarse: true },
  ]) {
    const result = publishFloorFilmVolume({
      samples: [bad],
      cellSizeM,
      maxCells: 4,
      priorPublication: prior,
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'cap-coarse-double-count');
    assert.equal(result.publication, prior);
  }

  const mixedCell = publishFloorFilmVolume({
    samples: [
      sample('cap', 0.001, 0.001, 1e-9, FLOOR_FILM_OWNER.CAP),
      sample('coarse', 0.002, 0.002, 1e-9, FLOOR_FILM_OWNER.COARSE),
    ],
    cellSizeM,
    maxCells: 4,
    priorPublication: prior,
  });
  assert.equal(mixedCell.ok, false);
  assert.equal(mixedCell.reason, 'cap-coarse-double-count');
  assert.equal(mixedCell.publication, prior);
});

test('negative axes map to correct sparse cells and conserve volume', () => {
  const volumeM3 = 4e-9;
  const result = publish([
    sample('neg', -0.012, -0.020, volumeM3, FLOOR_FILM_OWNER.CAP),
  ]);
  assert.equal(result.ok, true);
  const cell = result.publication.cells[0];
  assert.ok(cell.ix < 0);
  assert.ok(cell.iz < 0);
  assert.equal(cell.ix, Math.floor(-0.012 / cellSizeM));
  assert.equal(cell.iz, Math.floor(-0.020 / cellSizeM));
  assert.equal(cell.areaM2 * cell.thicknessM, volumeM3);
  assert.equal(cell.owner, FLOOR_FILM_OWNER.CAP);
});

test('input order does not change published cell accounting', () => {
  const samples = [
    sample(30, 0.10, -0.05, 1e-9),
    sample(10, -0.10, 0.05, 2e-9),
    sample(20, 0.10, -0.05, 3e-9),
  ];
  const a = publish(samples);
  const b = publish([samples[2], samples[0], samples[1]]);
  assert.equal(a.ok, true);
  assert.deepEqual(a.publication, b.publication);
  assert.equal(a.publication.cellCount, 2);
  assert.equal(a.publication.admittedVolumeM3, 6e-9);
});

test('sparse cell capacity rejects without truncating occupied cells', () => {
  const prior = Object.freeze({ cellCount: 1, cells: Object.freeze([]) });
  const result = publish([
    sample('p0', 0.0, 0.0, 1e-9),
    sample('p1', 1.0, 1.0, 1e-9),
  ], { maxCells: 1, priorPublication: prior });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'cell-capacity');
  assert.equal(result.publication, prior);
});

test('invalid duplicate id, volume, coordinates and metrics reject with prior retained', () => {
  const prior = Object.freeze({ okPrior: true });
  const cases = [
    {
      samples: [sample('dup', 0, 0, 1e-9), sample('dup', 1, 1, 1e-9)],
      reason: 'duplicate-sample-id',
    },
    {
      samples: [sample('v', 0, 0, 0)],
      reason: 'invalid-volume',
    },
    {
      samples: [sample('n', Number.NaN, 0, 1e-9)],
      reason: 'invalid-coordinates',
    },
  ];
  for (const entry of cases) {
    const result = publishFloorFilmVolume({
      samples: entry.samples,
      cellSizeM,
      maxCells: 8,
      priorPublication: prior,
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, entry.reason);
    assert.equal(result.publication, prior);
  }
  const badMetrics = publishFloorFilmVolume({
    samples: [sample('m', 0, 0, 1e-9)],
    cellSizeM: 0.0080000005,
    maxCells: 8,
    priorPublication: prior,
  });
  assert.equal(badMetrics.ok, false);
  assert.equal(badMetrics.reason, 'invalid-metrics');
  assert.equal(badMetrics.publication, prior);
});

test('empty authorized set publishes zero sparse cells and conserves zero volume', () => {
  const result = publish([]);
  assert.equal(result.ok, true);
  assert.equal(result.publication.cellCount, 0);
  assert.equal(result.publication.admittedVolumeM3, 0);
  assert.deepEqual([...result.publication.cells], []);
});

test('sample iterable capacity bounds next to MAX_SAMPLES+1 and closes the generator', () => {
  const prior = Object.freeze({ marker: 'bounded-prior' });
  let nextCount = 0;
  let closed = false;
  function* overflowingSamples() {
    try {
      for (let i = 0; i < FLOOR_FILM_MAX_SAMPLES + 64; i++) {
        nextCount += 1;
        yield sample(i, 0, 0, 1e-9);
      }
    } finally {
      closed = true;
    }
  }

  const result = publishFloorFilmVolume({
    samples: overflowingSamples(),
    cellSizeM,
    maxCells: 8,
    priorPublication: prior,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'sample-capacity');
  assert.equal(result.publication, prior);
  assert.equal(nextCount, FLOOR_FILM_MAX_SAMPLES + 1);
  assert.equal(closed, true);
});

test('thrown sample iterator diagnoses without partial update and retains prior', () => {
  const prior = Object.freeze({ marker: 'iterator-prior', cellCount: 3 });
  let nextCount = 0;
  let closed = false;
  function* throwingSamples() {
    try {
      nextCount += 1;
      yield sample('first', 0, 0, 1e-9);
      nextCount += 1;
      throw new Error('iterator-fault');
    } finally {
      closed = true;
    }
  }

  const result = publishFloorFilmVolume({
    samples: throwingSamples(),
    cellSizeM,
    maxCells: 8,
    priorPublication: prior,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'sample-iterator-error');
  assert.equal(result.publication, prior);
  assert.equal(nextCount, 2);
  assert.equal(closed, true);
});
