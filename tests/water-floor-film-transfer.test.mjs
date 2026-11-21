import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commitFloorFilmTransfer,
  FLOOR_FILM_TRANSFER_OWNER,
  FLOOR_FILM_TRANSFER_MAX_SAMPLES,
} from '../engine/water/floor-film-transfer.mjs';

const f32 = Math.fround;
const cellSizeM = f32(0.008);
const pose = Object.freeze({
  x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
});

function sample(id, x, z, volumeM3, owner) {
  return { id, x: f32(x), z: f32(z), volumeM3, owner };
}

function frame(owner, samples, extras = {}) {
  return {
    revision: extras.revision ?? 1,
    sceneId: extras.sceneId ?? 'lab-glass',
    pose: extras.pose ?? pose,
    samples,
  };
}

function commit(options = {}) {
  return commitFloorFilmTransfer({
    revision: options.revision ?? 1,
    sceneId: options.sceneId ?? 'lab-glass',
    pose: options.pose ?? pose,
    cellSizeM,
    maxCells: options.maxCells ?? 64,
    floorY: options.floorY ?? 0,
    coarse: options.coarse ?? frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, []),
    cap: options.cap ?? frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: options.film,
    eligibleTransfers: options.eligibleTransfers ?? [],
    priorLedger: options.priorLedger ?? null,
  });
}

function volumeSum(samples) {
  return samples.reduce((sum, entry) => sum + entry.volumeM3, 0);
}

function assertVolumeClose(actual, expected) {
  assert.ok(
    Math.abs(actual - expected) <= Math.max(1e-18, 8 * Number.EPSILON * Math.abs(expected)),
    `volume ${actual} !≈ ${expected}`,
  );
}

test('explicit transfers conserve volume across coarse, cap and film owners', () => {
  const coarseSamples = [
    sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    sample('c1', 0.020, 0.001, 3e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
  ];
  const capSamples = [
    sample('p0', -0.010, 0.002, 4e-9, FLOOR_FILM_TRANSFER_OWNER.CAP),
    sample('p1', -0.020, 0.002, 5e-9, FLOOR_FILM_TRANSFER_OWNER.CAP),
  ];
  const before = volumeSum(coarseSamples) + volumeSum(capSamples);
  const result = commit({
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, coarseSamples),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, capSamples),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: [
      { id: 'c1', from: FLOOR_FILM_TRANSFER_OWNER.COARSE },
      { id: 'p0', from: FLOOR_FILM_TRANSFER_OWNER.CAP },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, null);
  assert.equal(result.ledger.coarse.sampleCount, 1);
  assert.equal(result.ledger.cap.sampleCount, 1);
  assert.equal(result.ledger.film.sampleCount, 2);
  assert.equal(result.ledger.transferred.count, 2);
  assert.equal(result.ledger.transferred.volumeM3, 7e-9);
  assert.deepEqual([...result.ledger.transferred.ids], ['c1', 'p0']);
  assert.equal(result.ledger.coarse.volumeM3, 2e-9);
  assert.equal(result.ledger.cap.volumeM3, 5e-9);
  assert.equal(result.ledger.film.volumeM3, 7e-9);
  const partitioned = result.ledger.coarse.volumeM3
    + result.ledger.cap.volumeM3
    + result.ledger.film.volumeM3;
  assert.ok(
    Math.abs(result.ledger.totalVolumeM3 - before)
      <= Math.max(1e-18, 8 * Number.EPSILON * Math.abs(before)),
  );
  assert.ok(
    Math.abs(partitioned - before)
      <= Math.max(1e-18, 8 * Number.EPSILON * Math.abs(before)),
  );
  assert.equal(result.ledger.film.publication.admittedVolumeM3, 7e-9);
  assert.equal(result.ledger.film.samples[0].owner, FLOOR_FILM_TRANSFER_OWNER.FILM);
  assert.equal(result.ledger.film.samples[0].provenance, FLOOR_FILM_TRANSFER_OWNER.COARSE);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.ledger));
  assert.ok(Object.isFrozen(result.ledger.film.publication));
});

test('existing film merges transferred volume and conserves all owners', () => {
  const priorFilmSample = {
    id: 'f0',
    x: f32(0.004),
    z: f32(0.004),
    volumeM3: 1e-9,
    owner: FLOOR_FILM_TRANSFER_OWNER.FILM,
    provenance: FLOOR_FILM_TRANSFER_OWNER.CAP,
  };
  const first = commit({
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [
      sample('p0', -0.010, 0.002, 3e-9, FLOOR_FILM_TRANSFER_OWNER.CAP),
    ]),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [priorFilmSample]),
    eligibleTransfers: [{ id: 'c0', from: FLOOR_FILM_TRANSFER_OWNER.COARSE }],
  });
  assert.equal(first.ok, true);
  assertVolumeClose(first.ledger.totalVolumeM3, 6e-9);
  assertVolumeClose(first.ledger.film.volumeM3, 3e-9);

  const second = commit({
    revision: 1,
    priorLedger: first.ledger,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...first.ledger.coarse.samples]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [...first.ledger.cap.samples]),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [...first.ledger.film.samples]),
    eligibleTransfers: [{ id: 'p0', from: FLOOR_FILM_TRANSFER_OWNER.CAP }],
  });
  assert.equal(second.ok, true);
  assert.equal(second.ledger.coarse.volumeM3, 0);
  assert.equal(second.ledger.cap.volumeM3, 0);
  assertVolumeClose(second.ledger.film.volumeM3, 6e-9);
  assertVolumeClose(second.ledger.totalVolumeM3, 6e-9);
  assert.equal(second.ledger.film.publication.sampleCount, 3);
});

test('reject stale revision, scene and pose mismatch preserve prior ledger', () => {
  const prior = commit({
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: [],
  }).ledger;
  assert.ok(prior);

  const stale = commit({
    revision: 2,
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...prior.coarse.samples], { revision: 2 }),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [], { revision: 2 }),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [], { revision: 2 }),
    eligibleTransfers: [],
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale-revision');
  assert.equal(stale.ledger, prior);

  const scene = commit({
    priorLedger: prior,
    sceneId: 'other-scene',
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...prior.coarse.samples], { sceneId: 'other-scene' }),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [], { sceneId: 'other-scene' }),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [], { sceneId: 'other-scene' }),
    eligibleTransfers: [],
  });
  assert.equal(scene.ok, false);
  assert.equal(scene.reason, 'scene-mismatch');
  assert.equal(scene.ledger, prior);

  const badPose = { ...pose, x: f32(1) };
  const poseMismatch = commit({
    priorLedger: prior,
    pose: badPose,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...prior.coarse.samples], { pose: badPose }),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [], { pose: badPose }),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [], { pose: badPose }),
    eligibleTransfers: [],
  });
  assert.equal(poseMismatch.ok, false);
  assert.equal(poseMismatch.reason, 'pose-mismatch');
  assert.equal(poseMismatch.ledger, prior);
});

test('missing, duplicate and fabricated transfer IDs reject atomically', () => {
  const prior = Object.freeze({ marker: 'keep', revision: 1, sceneId: 'lab-glass', pose });
  const coarseSamples = [
    sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
  ];
  const capSamples = [
    sample('p0', -0.010, 0.002, 3e-9, FLOOR_FILM_TRANSFER_OWNER.CAP),
  ];

  const missing = commit({
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, coarseSamples),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, capSamples),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: [{ id: 'ghost', from: FLOOR_FILM_TRANSFER_OWNER.COARSE }],
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'missing-transfer-id');
  assert.equal(missing.ledger, prior);

  const fabricated = commit({
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, coarseSamples),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, capSamples),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: [{ id: 'p0', from: FLOOR_FILM_TRANSFER_OWNER.COARSE }],
  });
  assert.equal(fabricated.ok, false);
  assert.equal(fabricated.reason, 'fabricated-transfer-id');
  assert.equal(fabricated.ledger, prior);

  const duplicate = commit({
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, coarseSamples),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, capSamples),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: [
      { id: 'c0', from: FLOOR_FILM_TRANSFER_OWNER.COARSE },
      { id: 'c0', from: FLOOR_FILM_TRANSFER_OWNER.COARSE },
    ],
  });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, 'duplicate-transfer-id');
  assert.equal(duplicate.ledger, prior);
});

test('omitting film when prior ledger holds film fails instead of losing it', () => {
  const seeded = commit({
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: [{ id: 'c0', from: FLOOR_FILM_TRANSFER_OWNER.COARSE }],
  });
  assert.equal(seeded.ok, true);
  assert.ok(seeded.ledger.film.sampleCount > 0);

  const lost = commit({
    priorLedger: seeded.ledger,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, []),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: undefined,
    eligibleTransfers: [],
  });
  assert.equal(lost.ok, false);
  assert.equal(lost.reason, 'missing-film-state');
  assert.equal(lost.ledger, seeded.ledger);
  assert.equal(lost.ledger.film.volumeM3, 2e-9);
});

test('owner-frame revision skew rejects as stale without partial partition', () => {
  const prior = Object.freeze({ marker: 'skew', revision: 1, sceneId: 'lab-glass', pose });
  const result = commit({
    revision: 1,
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ], { revision: 2 }),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: [{ id: 'c0', from: FLOOR_FILM_TRANSFER_OWNER.COARSE }],
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'stale-revision');
  assert.equal(result.ledger, prior);
});

test('transfer iterable capacity and thrown iterator retain prior full object', () => {
  const prior = Object.freeze({ marker: 'bounded', revision: 1, sceneId: 'lab-glass', pose });
  let nextCount = 0;
  let closed = false;
  function* overflowingTransfers() {
    try {
      for (let i = 0; i < FLOOR_FILM_TRANSFER_MAX_SAMPLES + 4; i++) {
        nextCount += 1;
        yield { id: `t${i}`, from: FLOOR_FILM_TRANSFER_OWNER.COARSE };
      }
    } finally {
      closed = true;
    }
  }
  const overflow = commit({
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: overflowingTransfers(),
  });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.reason, 'transfer-capacity');
  assert.equal(overflow.ledger, prior);
  assert.equal(nextCount, FLOOR_FILM_TRANSFER_MAX_SAMPLES + 1);
  assert.equal(closed, true);

  let throwCount = 0;
  let throwClosed = false;
  function* throwingTransfers() {
    try {
      throwCount += 1;
      yield { id: 'c0', from: FLOOR_FILM_TRANSFER_OWNER.COARSE };
      throwCount += 1;
      throw new Error('transfer-fault');
    } finally {
      throwClosed = true;
    }
  }
  const thrown = commit({
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    eligibleTransfers: throwingTransfers(),
  });
  assert.equal(thrown.ok, false);
  assert.equal(thrown.reason, 'transfer-iterator-error');
  assert.equal(thrown.ledger, prior);
  assert.equal(throwCount, 2);
  assert.equal(throwClosed, true);
});

test('empty eligibility republishes existing film without moving volume', () => {
  const filmSample = {
    id: 'f0',
    x: f32(0.004),
    z: f32(0.004),
    volumeM3: 1.5e-9,
    owner: FLOOR_FILM_TRANSFER_OWNER.FILM,
    provenance: FLOOR_FILM_TRANSFER_OWNER.COARSE,
  };
  const result = commit({
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [
      sample('p0', -0.010, 0.002, 3e-9, FLOOR_FILM_TRANSFER_OWNER.CAP),
    ]),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [filmSample]),
    eligibleTransfers: [],
  });
  assert.equal(result.ok, true);
  assert.equal(result.ledger.transferred.count, 0);
  assert.equal(result.ledger.coarse.volumeM3, 2e-9);
  assert.equal(result.ledger.cap.volumeM3, 3e-9);
  assert.equal(result.ledger.film.volumeM3, 1.5e-9);
  assert.equal(result.ledger.totalVolumeM3, 6.5e-9);
  assert.equal(result.ledger.film.publication.admittedVolumeM3, 1.5e-9);
});
