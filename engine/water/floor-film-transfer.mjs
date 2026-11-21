/** Deterministic shared CPU QA transfer ledger for same-revision optical
 * owners (coarse / cap / film). Reuses publishFloorFilmVolume. One immutable
 * commit moves explicitly eligible owned sample IDs and exact volume into film
 * and partitions prior coarse/cap remainder. Does not infer eligibility, change
 * the solver, mutate GPU packets or claim gameplay activation.
 *
 * Committed contact evidence may feed this ledger only through
 * handoffCommittedFloorFilmTransfer, which requires explicit retention policy
 * plus same-step trusted contact state — never contact bits alone.
 */
import {
  publishFloorFilmVolume,
  FLOOR_FILM_OWNER,
  FLOOR_FILM_MAX_SAMPLES,
} from './floor-film-volume.mjs';
import { resolveFloorFilmContactEligibility } from './floor-film-contact-evidence.mjs';

const f32 = Math.fround;
const MIN_NORMAL = 2 ** -126;
const MAX_LOCAL_M = 4096;
const MAX_CELLS = 1048576;
const MIN_VOLUME_M3 = 1e-18;
const MAX_VOLUME_M3 = 0.5;
const OWNER_CAP = FLOOR_FILM_OWNER.CAP;
const OWNER_COARSE = FLOOR_FILM_OWNER.COARSE;
const OWNER_FILM = 'film';
const SOURCE_OWNERS = Object.freeze([OWNER_COARSE, OWNER_CAP]);

function fail(reason, priorLedger) {
  return Object.freeze({
    ok: false,
    reason,
    ledger: priorLedger ?? null,
  });
}

function canonicalFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && f32(value) === value;
}

function validatePriorLedger(priorLedger) {
  if (priorLedger == null) return null;
  if (typeof priorLedger !== 'object' || Array.isArray(priorLedger)) return undefined;
  return priorLedger;
}

function compareIds(a, b) {
  const ta = typeof a;
  const tb = typeof b;
  if (ta !== tb) return ta < tb ? -1 : 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function freezePose(pose) {
  return Object.freeze({
    x: pose.x,
    y: pose.y,
    z: pose.z,
    qx: pose.qx,
    qy: pose.qy,
    qz: pose.qz,
    qw: pose.qw,
  });
}

function validatePose(pose) {
  if (pose == null || typeof pose !== 'object' || Array.isArray(pose)) return null;
  const keys = ['x', 'y', 'z', 'qx', 'qy', 'qz', 'qw'];
  for (const key of keys) {
    if (!canonicalFinite(pose[key]) || Math.abs(pose[key]) > MAX_LOCAL_M) return null;
  }
  return freezePose(pose);
}

function posesEqual(a, b) {
  if (a == null || b == null) return false;
  return a.x === b.x && a.y === b.y && a.z === b.z
    && a.qx === b.qx && a.qy === b.qy && a.qz === b.qz && a.qw === b.qw;
}

function sceneIdsEqual(a, b) {
  return a === b && (typeof a === 'string' || (typeof a === 'number' && Number.isFinite(a)));
}

/**
 * Consume at most maxItems+1 values from an arbitrary Iterable.
 * Overflow closes the iterator; thrown next() diagnoses without partial commit.
 */
function collectBounded(iterable, maxItems, prior, capacityReason, iteratorReason, invalidReason) {
  if (iterable == null || typeof iterable[Symbol.iterator] !== 'function') {
    return fail(invalidReason, prior);
  }
  const iterator = iterable[Symbol.iterator]();
  if (iterator == null || typeof iterator.next !== 'function') {
    return fail(invalidReason, prior);
  }

  const values = [];
  let closed = false;
  const closeIterator = () => {
    if (closed) return;
    closed = true;
    if (typeof iterator.return === 'function') {
      try {
        iterator.return();
      } catch {
        // Close errors must not replace the capacity/iterator diagnosis.
      }
    }
  };

  for (;;) {
    let step;
    try {
      step = iterator.next();
    } catch {
      closeIterator();
      return fail(iteratorReason, prior);
    }
    if (step == null || typeof step !== 'object') {
      closeIterator();
      return fail(invalidReason, prior);
    }
    if (step.done) break;
    values.push(step.value);
    if (values.length > maxItems) {
      closeIterator();
      return fail(capacityReason, prior);
    }
  }

  return { ok: true, values };
}

function validateSampleId(id) {
  if (!(typeof id === 'string' || typeof id === 'number')) return false;
  if (typeof id === 'number' && (!Number.isFinite(id) || Object.is(id, -0))) return false;
  return true;
}

function normalizeOwnedSample(sample, expectedOwner, prior) {
  if (sample == null || typeof sample !== 'object' || Array.isArray(sample)) {
    return fail('invalid-sample', prior);
  }
  const { id, x, z, volumeM3, owner } = sample;
  if (!validateSampleId(id)) return fail('invalid-sample-id', prior);
  if (owner !== expectedOwner) {
    if (owner == null) return fail('missing-owner', prior);
    return fail('owner-partition-mismatch', prior);
  }
  if (sample.owners != null || sample.capOwner != null || sample.coarseOwner != null
    || (sample.cap === true && sample.coarse === true)
    || (typeof owner === 'string' && owner.includes('|'))
    || Array.isArray(owner)) {
    return fail('cap-coarse-double-count', prior);
  }
  if (!canonicalFinite(x) || !canonicalFinite(z)
    || Math.abs(x) > MAX_LOCAL_M || Math.abs(z) > MAX_LOCAL_M) {
    return fail('invalid-coordinates', prior);
  }
  if (!Number.isFinite(volumeM3) || !(volumeM3 >= MIN_VOLUME_M3) || !(volumeM3 <= MAX_VOLUME_M3)
    || !Number.isFinite(f32(volumeM3))) {
    return fail('invalid-volume', prior);
  }
  return {
    ok: true,
    sample: Object.freeze({
      id,
      x,
      z,
      volumeM3: +volumeM3,
      owner,
      provenance: expectedOwner,
    }),
  };
}

function indexOwnerSamples(rawSamples, expectedOwner, prior, seenGlobal) {
  const collected = collectBounded(
    rawSamples,
    FLOOR_FILM_MAX_SAMPLES,
    prior,
    'sample-capacity',
    'sample-iterator-error',
    'invalid-samples',
  );
  if (!collected.ok) return collected;

  const byId = new Map();
  const ordered = [];
  let volumeM3 = 0;
  for (let i = 0; i < collected.values.length; i++) {
    const normalized = normalizeOwnedSample(collected.values[i], expectedOwner, prior);
    if (!normalized.ok) return normalized;
    const sample = normalized.sample;
    if (seenGlobal.has(sample.id) || byId.has(sample.id)) {
      return fail('duplicate-sample-id', prior);
    }
    seenGlobal.add(sample.id);
    byId.set(sample.id, sample);
    ordered.push(sample);
    volumeM3 += sample.volumeM3;
    if (!Number.isFinite(volumeM3) || volumeM3 > MAX_VOLUME_M3 * FLOOR_FILM_MAX_SAMPLES) {
      return fail('volume-overflow', prior);
    }
  }

  ordered.sort((a, b) => compareIds(a.id, b.id));
  return {
    ok: true,
    byId,
    samples: Object.freeze(ordered.slice()),
    volumeM3,
  };
}

function normalizeFilmSample(sample, prior) {
  if (sample == null || typeof sample !== 'object' || Array.isArray(sample)) {
    return fail('invalid-sample', prior);
  }
  const { id, x, z, volumeM3 } = sample;
  if (!validateSampleId(id)) return fail('invalid-sample-id', prior);
  // Film bag may carry optical owner `film` or retain prior provenance labels.
  const optical = sample.owner;
  let provenance = sample.provenance;
  if (optical === OWNER_FILM) {
    if (provenance !== OWNER_CAP && provenance !== OWNER_COARSE) {
      return fail('invalid-film-provenance', prior);
    }
  } else if (optical === OWNER_CAP || optical === OWNER_COARSE) {
    provenance = optical;
  } else if (optical == null) {
    return fail('missing-owner', prior);
  } else {
    return fail('invalid-owner', prior);
  }
  if (!canonicalFinite(x) || !canonicalFinite(z)
    || Math.abs(x) > MAX_LOCAL_M || Math.abs(z) > MAX_LOCAL_M) {
    return fail('invalid-coordinates', prior);
  }
  if (!Number.isFinite(volumeM3) || !(volumeM3 >= MIN_VOLUME_M3) || !(volumeM3 <= MAX_VOLUME_M3)
    || !Number.isFinite(f32(volumeM3))) {
    return fail('invalid-volume', prior);
  }
  return {
    ok: true,
    sample: Object.freeze({
      id,
      x,
      z,
      volumeM3: +volumeM3,
      owner: OWNER_FILM,
      provenance,
    }),
  };
}

function indexFilmSamples(rawSamples, prior, seenGlobal) {
  const collected = collectBounded(
    rawSamples,
    FLOOR_FILM_MAX_SAMPLES,
    prior,
    'sample-capacity',
    'sample-iterator-error',
    'invalid-samples',
  );
  if (!collected.ok) return collected;

  const byId = new Map();
  const ordered = [];
  let volumeM3 = 0;
  for (let i = 0; i < collected.values.length; i++) {
    const normalized = normalizeFilmSample(collected.values[i], prior);
    if (!normalized.ok) return normalized;
    const sample = normalized.sample;
    if (seenGlobal.has(sample.id) || byId.has(sample.id)) {
      return fail('duplicate-sample-id', prior);
    }
    seenGlobal.add(sample.id);
    byId.set(sample.id, sample);
    ordered.push(sample);
    volumeM3 += sample.volumeM3;
    if (!Number.isFinite(volumeM3) || volumeM3 > MAX_VOLUME_M3 * FLOOR_FILM_MAX_SAMPLES) {
      return fail('volume-overflow', prior);
    }
  }
  ordered.sort((a, b) => compareIds(a.id, b.id));
  return {
    ok: true,
    byId,
    samples: Object.freeze(ordered.slice()),
    volumeM3,
  };
}

function ownerFrameMatches(frame, revision, sceneId, pose, prior) {
  if (frame == null || typeof frame !== 'object' || Array.isArray(frame)) {
    return fail('invalid-owner-frame', prior);
  }
  if (frame.revision !== revision) return fail('stale-revision', prior);
  if (!sceneIdsEqual(frame.sceneId, sceneId)) return fail('scene-mismatch', prior);
  const framePose = validatePose(frame.pose);
  if (framePose == null || !posesEqual(framePose, pose)) return fail('pose-mismatch', prior);
  return { ok: true };
}

function volumeGuard(expected) {
  return Math.max(1e-18, 8 * Number.EPSILON * Math.abs(expected));
}

function publishFilmFromSamples(filmSamples, metrics, priorFilmPublication) {
  // Film is one optical owner: reuse the volume publisher with a uniform
  // cap/coarse label so mixed prior provenance can share a sparse cell.
  // Per-sample provenance remains on the ledger film records themselves.
  const volumeSamples = filmSamples.map(sample => Object.freeze({
    id: sample.id,
    x: sample.x,
    z: sample.z,
    volumeM3: sample.volumeM3,
    owner: OWNER_COARSE,
  }));
  return publishFloorFilmVolume({
    samples: volumeSamples,
    cellSizeM: metrics.cellSizeM,
    maxCells: metrics.maxCells,
    floorY: metrics.floorY,
    priorPublication: priorFilmPublication,
  });
}

function freezeOwnerPartition(samples, volumeM3) {
  return Object.freeze({
    sampleCount: samples.length,
    volumeM3,
    samples,
  });
}

/**
 * Pure immutable commit of explicit coarse/cap → film transfers at one revision.
 * Rejects retain the unchanged prior ledger object; never mutates inputs.
 *
 * @param {object} input
 * @param {number} input.revision integer revision shared by all optical owners
 * @param {string|number} input.sceneId scene identity
 * @param {object} input.pose local f32 pose {x,y,z,qx,qy,qz,qw}
 * @param {number} input.cellSizeM positive canonical f32 floor cell pitch (m)
 * @param {number} input.maxCells sparse cell capacity for film republish
 * @param {number} [input.floorY=0]
 * @param {object} input.coarse same-revision coarse owner frame {revision,sceneId,pose,samples}
 * @param {object} input.cap same-revision cap owner frame
 * @param {object|null|undefined} input.film existing film frame; required when prior film exists
 * @param {Iterable<object>} input.eligibleTransfers explicit {id, from:'coarse'|'cap'} records
 * @param {object|null} [input.priorLedger=null] retained full object on reject
 */
export function commitFloorFilmTransfer(input = {}) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('invalid-input', null);
  }
  const prior = validatePriorLedger(input.priorLedger);
  if (prior === undefined) return fail('invalid-prior-ledger', null);

  const revision = input.revision;
  if (!Number.isInteger(revision) || revision < 1 || revision > 0xffffffff) {
    return fail('invalid-revision', prior);
  }
  if (prior != null) {
    if (!Number.isInteger(prior.revision) || prior.revision !== revision) {
      return fail('stale-revision', prior);
    }
  }

  const sceneId = input.sceneId;
  if (!(typeof sceneId === 'string' || (typeof sceneId === 'number' && Number.isFinite(sceneId)))) {
    return fail('invalid-scene', prior);
  }
  const pose = validatePose(input.pose);
  if (pose == null) return fail('invalid-pose', prior);

  if (prior != null) {
    if (!sceneIdsEqual(prior.sceneId, sceneId)) return fail('scene-mismatch', prior);
    const priorPose = validatePose(prior.pose);
    if (priorPose == null || !posesEqual(priorPose, pose)) return fail('pose-mismatch', prior);
  }

  const cellSizeM = input.cellSizeM;
  const maxCells = input.maxCells;
  const floorY = input.floorY === undefined ? 0 : input.floorY;
  if (!canonicalFinite(cellSizeM) || !(cellSizeM >= MIN_NORMAL) || !(cellSizeM <= MAX_LOCAL_M)
    || !Number.isInteger(maxCells) || maxCells < 0 || maxCells > MAX_CELLS
    || !canonicalFinite(floorY) || Math.abs(floorY) > MAX_LOCAL_M) {
    return fail('invalid-metrics', prior);
  }
  const metrics = Object.freeze({ cellSizeM, maxCells, floorY });

  for (const name of SOURCE_OWNERS) {
    const match = ownerFrameMatches(input[name], revision, sceneId, pose, prior);
    if (!match.ok) return match;
  }

  const priorFilmVolume = prior?.film?.volumeM3 ?? 0;
  const priorFilmCount = prior?.film?.sampleCount ?? 0;
  const priorHasFilm = prior != null && (priorFilmCount > 0 || priorFilmVolume > 0
    || (Array.isArray(prior?.film?.samples) && prior.film.samples.length > 0)
    || prior?.film?.publication != null);
  if (priorHasFilm && (input.film == null)) {
    // Existing film state must be supplied explicitly; never drop it by omission.
    return fail('missing-film-state', prior);
  }
  if (input.film != null) {
    const match = ownerFrameMatches(input.film, revision, sceneId, pose, prior);
    if (!match.ok) return match;
  }

  const seenGlobal = new Set();
  const coarse = indexOwnerSamples(input.coarse.samples, OWNER_COARSE, prior, seenGlobal);
  if (!coarse.ok) return coarse;
  const cap = indexOwnerSamples(input.cap.samples, OWNER_CAP, prior, seenGlobal);
  if (!cap.ok) return cap;

  let filmPrior = { ok: true, byId: new Map(), samples: Object.freeze([]), volumeM3: 0 };
  if (input.film != null) {
    // Film IDs are a separate optical partition; allow overlap check only within film.
    const filmSeen = new Set();
    filmPrior = indexFilmSamples(input.film.samples, prior, filmSeen);
    if (!filmPrior.ok) return filmPrior;
    for (const id of filmSeen) {
      if (seenGlobal.has(id)) return fail('duplicate-sample-id', prior);
      seenGlobal.add(id);
    }
  }

  const eligibleCollected = collectBounded(
    input.eligibleTransfers,
    FLOOR_FILM_MAX_SAMPLES,
    prior,
    'transfer-capacity',
    'transfer-iterator-error',
    'invalid-transfers',
  );
  if (!eligibleCollected.ok) return eligibleCollected;

  const transferIds = new Set();
  const transfers = [];
  for (let i = 0; i < eligibleCollected.values.length; i++) {
    const entry = eligibleCollected.values[i];
    if (entry == null || typeof entry !== 'object' || Array.isArray(entry)) {
      return fail('invalid-transfer', prior);
    }
    const { id, from } = entry;
    if (!validateSampleId(id)) return fail('invalid-transfer-id', prior);
    if (from !== OWNER_COARSE && from !== OWNER_CAP) {
      return fail('invalid-transfer-source', prior);
    }
    if (transferIds.has(id)) return fail('duplicate-transfer-id', prior);
    transferIds.add(id);

    const source = from === OWNER_COARSE ? coarse : cap;
    const owned = source.byId.get(id);
    if (!owned) {
      // Explicit eligibility cannot invent IDs; missing/wrong-owner are rejects.
      const other = from === OWNER_COARSE ? cap : coarse;
      if (other.byId.has(id) || filmPrior.byId.has(id)) {
        return fail('fabricated-transfer-id', prior);
      }
      return fail('missing-transfer-id', prior);
    }
    transfers.push(Object.freeze({
      id,
      from,
      volumeM3: owned.volumeM3,
      sample: owned,
    }));
  }

  transfers.sort((a, b) => compareIds(a.id, b.id));

  const coarseRemainder = [];
  for (const sample of coarse.samples) {
    if (!transferIds.has(sample.id)) coarseRemainder.push(sample);
  }
  const capRemainder = [];
  for (const sample of cap.samples) {
    if (!transferIds.has(sample.id)) capRemainder.push(sample);
  }

  const filmSamples = [];
  for (const sample of filmPrior.samples) {
    filmSamples.push(sample);
  }
  let transferredVolumeM3 = 0;
  for (const transfer of transfers) {
    if (filmPrior.byId.has(transfer.id)) return fail('duplicate-sample-id', prior);
    const moved = Object.freeze({
      id: transfer.sample.id,
      x: transfer.sample.x,
      z: transfer.sample.z,
      volumeM3: transfer.sample.volumeM3,
      owner: OWNER_FILM,
      provenance: transfer.sample.owner,
    });
    filmSamples.push(moved);
    transferredVolumeM3 += transfer.volumeM3;
    if (!Number.isFinite(transferredVolumeM3)) return fail('volume-overflow', prior);
  }
  filmSamples.sort((a, b) => compareIds(a.id, b.id));

  if (filmSamples.length > FLOOR_FILM_MAX_SAMPLES) {
    return fail('sample-capacity', prior);
  }

  const priorFilmPublication = prior?.film?.publication ?? null;
  const filmPublish = publishFilmFromSamples(filmSamples, metrics, priorFilmPublication);
  if (!filmPublish.ok) {
    // Film republish failure must not destroy an existing film publication.
    return fail(filmPublish.reason ?? 'film-publish-rejected', prior);
  }

  const coarseVolume = coarseRemainder.reduce((sum, sample) => sum + sample.volumeM3, 0);
  const capVolume = capRemainder.reduce((sum, sample) => sum + sample.volumeM3, 0);
  const filmVolume = filmSamples.reduce((sum, sample) => sum + sample.volumeM3, 0);
  const before = coarse.volumeM3 + cap.volumeM3 + filmPrior.volumeM3;
  const after = coarseVolume + capVolume + filmVolume;
  if (!Number.isFinite(before) || !Number.isFinite(after)
    || Math.abs(after - before) > volumeGuard(before)) {
    return fail('volume-accounting', prior);
  }
  if (Math.abs(filmVolume - filmPublish.publication.admittedVolumeM3)
    > volumeGuard(filmVolume)) {
    return fail('volume-accounting', prior);
  }

  const ledger = Object.freeze({
    revision,
    sceneId,
    pose,
    cellSizeM,
    maxCells,
    floorY,
    coarse: freezeOwnerPartition(Object.freeze(coarseRemainder.slice()), coarseVolume),
    cap: freezeOwnerPartition(Object.freeze(capRemainder.slice()), capVolume),
    film: Object.freeze({
      sampleCount: filmSamples.length,
      volumeM3: filmVolume,
      samples: Object.freeze(filmSamples.slice()),
      publication: filmPublish.publication,
    }),
    transferred: Object.freeze({
      count: transfers.length,
      volumeM3: transferredVolumeM3,
      ids: Object.freeze(transfers.map(transfer => transfer.id)),
      records: Object.freeze(transfers.map(transfer => Object.freeze({
        id: transfer.id,
        from: transfer.from,
        volumeM3: transfer.volumeM3,
      }))),
    }),
    totalVolumeM3: after,
  });

  return Object.freeze({
    ok: true,
    reason: null,
    ledger,
  });
}

/**
 * Conservative handoff: committed same-step floor-contact evidence + explicit
 * retention policy → existing commitFloorFilmTransfer. Rejects preserve the
 * incoming prior ledger object and its mass accounting. Does not invent a
 * parallel ledger or GPU readback.
 *
 * @param {object} input same fields as commitFloorFilmTransfer, plus:
 * @param {object} input.committedFloorContacts trusted committed contact packet
 * @param {object} input.retentionPolicy explicit retain/bounce/in-flight decisions
 * @param {object} [input.ledgerFrame] defaults to revision/sceneId/pose/step/count
 * @param {number} [input.step] required when ledgerFrame omitted
 * @param {number} [input.count] required when ledgerFrame omitted
 */
export function handoffCommittedFloorFilmTransfer(input = {}) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('invalid-input', null);
  }
  const prior = validatePriorLedger(input.priorLedger);
  if (prior === undefined) return fail('invalid-prior-ledger', null);

  if (input.committedFloorContacts == null) {
    return fail('missing-committed-floor-contacts', prior);
  }
  if (input.retentionPolicy == null) {
    return fail('retention-policy-required', prior);
  }

  const packet = input.committedFloorContacts;
  const frame = input.ledgerFrame ?? Object.freeze({
    revision: input.revision,
    sceneId: input.sceneId,
    pose: input.pose,
    step: input.step ?? packet?.step,
    count: input.count ?? packet?.count,
  });

  const eligibility = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    retentionPolicy: input.retentionPolicy,
    ledgerFrame: frame,
    wettingPolicy: input.wettingPolicy ?? null,
    priorContactEvidence: prior?.contactEvidence ?? input.priorContactEvidence ?? null,
  });
  if (!eligibility.ok) {
    return fail(eligibility.reason, prior);
  }

  const committed = commitFloorFilmTransfer({
    revision: input.revision,
    sceneId: input.sceneId,
    pose: input.pose,
    cellSizeM: input.cellSizeM,
    maxCells: input.maxCells,
    floorY: input.floorY,
    coarse: input.coarse,
    cap: input.cap,
    film: input.film,
    eligibleTransfers: eligibility.eligibleTransfers,
    priorLedger: prior,
  });
  if (!committed.ok) {
    // Mass and prior ledger object retained unchanged on transfer reject.
    return committed;
  }

  return Object.freeze({
    ok: true,
    reason: null,
    ledger: Object.freeze({
      ...committed.ledger,
      contactEvidence: Object.freeze({
        revision: eligibility.contactRevision,
        step: eligibility.contactStep,
        retainedCount: eligibility.retainedCount,
      }),
    }),
  });
}

export const FLOOR_FILM_TRANSFER_OWNER = Object.freeze({
  CAP: OWNER_CAP,
  COARSE: OWNER_COARSE,
  FILM: OWNER_FILM,
});

export const FLOOR_FILM_TRANSFER_MAX_SAMPLES = FLOOR_FILM_MAX_SAMPLES;
