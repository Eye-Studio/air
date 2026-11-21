import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commitFloorFilmTransfer,
  handoffCommittedFloorFilmTransfer,
  FLOOR_FILM_TRANSFER_OWNER,
  FLOOR_FILM_TRANSFER_MAX_SAMPLES,
} from '../engine/water/floor-film-transfer.mjs';
import {
  FLOOR_FILM_CONTACT_EMIT,
  FLOOR_FILM_CONTACT_RETENTION,
} from '../engine/water/floor-film-contact-evidence.mjs';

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

function committedPacket({ step = 1, bits = [1, 1], statusWords = [0, 0, 0, 0] } = {}) {
  return {
    revision: 1,
    sceneId: 'lab-glass',
    pose,
    step,
    count: bits.length,
    status: new Uint32Array(statusWords),
    particleFloorContactBits: bits,
    trustedProducer: FLOOR_FILM_CONTACT_EMIT.predict,
  };
}

function handoff(options = {}) {
  const bits = options.bits ?? [1, 1];
  const packet = options.committedFloorContacts ?? committedPacket({
    step: options.step ?? 1,
    bits,
    statusWords: options.statusWords,
  });
  return handoffCommittedFloorFilmTransfer({
    revision: options.revision ?? 1,
    sceneId: options.sceneId ?? 'lab-glass',
    pose: options.pose ?? pose,
    step: options.step ?? packet.step,
    count: packet.count,
    cellSizeM,
    maxCells: options.maxCells ?? 64,
    floorY: options.floorY ?? 0,
    coarse: options.coarse ?? frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: options.cap ?? frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [
      sample('p0', -0.010, 0.002, 3e-9, FLOOR_FILM_TRANSFER_OWNER.CAP),
    ]),
    film: options.film ?? frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    committedFloorContacts: packet,
    retentionPolicy: options.retentionPolicy,
    priorLedger: options.priorLedger ?? null,
  });
}

test('committed handoff retains explicit film and conserves volume; bounce skips', () => {
  const retained = handoff({
    retentionPolicy: {
      decisions: [
        {
          particleIndex: 0,
          disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
          id: 'c0',
          from: FLOOR_FILM_TRANSFER_OWNER.COARSE,
        },
        {
          particleIndex: 1,
          disposition: FLOOR_FILM_CONTACT_RETENTION.BOUNCE,
        },
      ],
    },
  });
  assert.equal(retained.ok, true);
  assert.equal(retained.ledger.transferred.count, 1);
  assert.equal(retained.ledger.transferred.volumeM3, 2e-9);
  assert.equal(retained.ledger.coarse.volumeM3, 0);
  assert.equal(retained.ledger.cap.volumeM3, 3e-9);
  assert.equal(retained.ledger.film.volumeM3, 2e-9);
  assertVolumeClose(retained.ledger.totalVolumeM3, 5e-9);
  assert.equal(retained.ledger.contactEvidence.step, 1);
  assert.equal(retained.ledger.contactEvidence.retainedCount, 1);

  const bounced = handoff({
    step: 2,
    retentionPolicy: {
      decisions: [
        { particleIndex: 0, disposition: FLOOR_FILM_CONTACT_RETENTION.BOUNCE },
        { particleIndex: 1, disposition: FLOOR_FILM_CONTACT_RETENTION.BOUNCE },
      ],
    },
  });
  assert.equal(bounced.ok, true);
  assert.equal(bounced.ledger.transferred.count, 0);
  assert.equal(bounced.ledger.coarse.volumeM3, 2e-9);
  assert.equal(bounced.ledger.cap.volumeM3, 3e-9);
  assert.equal(bounced.ledger.film.volumeM3, 0);
  assertVolumeClose(bounced.ledger.totalVolumeM3, 5e-9);
});

test('in-flight, missing retention, replay and capacity preserve prior ledger mass', () => {
  const prior = handoff({
    retentionPolicy: {
      decisions: [{
        particleIndex: 0,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c0',
        from: FLOOR_FILM_TRANSFER_OWNER.COARSE,
      }],
    },
  }).ledger;
  assert.ok(prior);
  const priorMass = prior.totalVolumeM3;

  const inFlight = handoff({
    step: 2,
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...prior.coarse.samples]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [...prior.cap.samples]),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [...prior.film.samples]),
    retentionPolicy: {
      decisions: [{
        particleIndex: 1,
        disposition: FLOOR_FILM_CONTACT_RETENTION.IN_FLIGHT,
        id: 'p0',
        from: FLOOR_FILM_TRANSFER_OWNER.CAP,
      }],
    },
  });
  assert.equal(inFlight.ok, false);
  assert.equal(inFlight.reason, 'contact-evidence-in-flight');
  assert.equal(inFlight.ledger, prior);
  assert.equal(inFlight.ledger.totalVolumeM3, priorMass);

  const missingPolicy = handoffCommittedFloorFilmTransfer({
    revision: 1,
    sceneId: 'lab-glass',
    pose,
    step: 2,
    count: 2,
    cellSizeM,
    maxCells: 64,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...prior.coarse.samples]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [...prior.cap.samples]),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [...prior.film.samples]),
    committedFloorContacts: committedPacket({ step: 2 }),
    priorLedger: prior,
  });
  assert.equal(missingPolicy.ok, false);
  assert.equal(missingPolicy.reason, 'retention-policy-required');
  assert.equal(missingPolicy.ledger, prior);

  const replay = handoff({
    step: 1,
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...prior.coarse.samples]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [...prior.cap.samples]),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [...prior.film.samples]),
    retentionPolicy: {
      decisions: [{
        particleIndex: 1,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'p0',
        from: FLOOR_FILM_TRANSFER_OWNER.CAP,
      }],
    },
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.reason, 'replayed-contact-evidence');
  assert.equal(replay.ledger, prior);

  const next = handoff({
    step: 2,
    priorLedger: prior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [...prior.coarse.samples]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, [...prior.cap.samples]),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, [...prior.film.samples]),
    retentionPolicy: {
      decisions: [{
        particleIndex: 1,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'p0',
        from: FLOOR_FILM_TRANSFER_OWNER.CAP,
      }],
    },
  });
  assert.equal(next.ok, true);
  assertVolumeClose(next.ledger.totalVolumeM3, priorMass);
  assert.equal(next.ledger.contactEvidence.step, 2);

  const overflowPrior = Object.freeze({
    marker: 'capacity',
    revision: 1,
    sceneId: 'lab-glass',
    pose,
    totalVolumeM3: 2e-9,
  });
  function* overflowingDecisions() {
    for (let i = 0; i < FLOOR_FILM_TRANSFER_MAX_SAMPLES + 4; i++) {
      yield {
        particleIndex: 0,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: `t${i}`,
        from: FLOOR_FILM_TRANSFER_OWNER.COARSE,
      };
    }
  }
  const capacity = handoff({
    bits: [1],
    priorLedger: overflowPrior,
    coarse: frame(FLOOR_FILM_TRANSFER_OWNER.COARSE, [
      sample('c0', 0.001, 0.001, 2e-9, FLOOR_FILM_TRANSFER_OWNER.COARSE),
    ]),
    cap: frame(FLOOR_FILM_TRANSFER_OWNER.CAP, []),
    film: frame(FLOOR_FILM_TRANSFER_OWNER.FILM, []),
    retentionPolicy: { decisions: overflowingDecisions() },
  });
  assert.equal(capacity.ok, false);
  assert.ok(
    capacity.reason === 'retention-policy-capacity'
      || capacity.reason === 'duplicate-retention-particle'
      || capacity.reason === 'transfer-capacity',
  );
  assert.equal(capacity.ledger, overflowPrior);
  assert.equal(capacity.ledger.totalVolumeM3, 2e-9);
});
