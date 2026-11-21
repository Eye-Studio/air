/** Standalone pure CPU conservative floor-film thickness reference.
 * Already-authorized disjoint floor liquid samples only. Not gameplay,
 * collision inference, spreading, unmeasured extents or image/puddle claims.
 */
const f32 = Math.fround;
const MIN_NORMAL = 2 ** -126;
const MAX_LOCAL_M = 4096;
const MAX_SAMPLES = 8192;
const MAX_CELLS = 1048576;
const MIN_VOLUME_M3 = 1e-18;
const MAX_VOLUME_M3 = 0.5;
const OWNER_CAP = 'cap';
const OWNER_COARSE = 'coarse';

function fail(reason, priorPublication) {
  return Object.freeze({
    ok: false,
    reason,
    publication: priorPublication ?? null,
  });
}

function canonicalFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && f32(value) === value;
}

function validatePrior(priorPublication) {
  if (priorPublication == null) return null;
  if (typeof priorPublication !== 'object' || Array.isArray(priorPublication)) {
    return undefined;
  }
  return priorPublication;
}

/**
 * Consume at most maxSamples+1 values from an arbitrary Iterable.
 * Overflow closes the iterator (via return) and rejects; thrown next()
 * diagnoses without leaving a partial sample list for publication.
 */
function collectSamplesBounded(iterable, maxSamples, prior) {
  const iterator = iterable[Symbol.iterator]();
  if (iterator == null || typeof iterator.next !== 'function') {
    return fail('invalid-samples', prior);
  }

  const samples = [];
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
      return fail('sample-iterator-error', prior);
    }
    if (step == null || typeof step !== 'object') {
      closeIterator();
      return fail('invalid-samples', prior);
    }
    if (step.done) break;
    samples.push(step.value);
    if (samples.length > maxSamples) {
      closeIterator();
      return fail('sample-capacity', prior);
    }
  }

  return { ok: true, samples };
}

function cellIndex(coordinate, cellSize) {
  // Floor division keeps negative axes on the correct sparse cell without AABB fill.
  const q = coordinate / cellSize;
  if (!Number.isFinite(q)) return null;
  const index = Math.floor(q);
  if (!Number.isSafeInteger(index) || Math.abs(index) > 0x7fffff) return null;
  return index;
}

function compareIds(a, b) {
  const ta = typeof a;
  const tb = typeof b;
  if (ta !== tb) return ta < tb ? -1 : 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Pure publish of sparse floor-film thickness from authorized samples.
 * Rejects return the unchanged prior publication; never mutates inputs.
 *
 * @param {object} input
 * @param {Iterable<object>} [input.samples] authorized disjoint floor samples
 * @param {number} input.cellSizeM positive canonical f32 floor cell pitch (m)
 * @param {number} input.maxCells sparse cell capacity; independent of empty AABB
 * @param {number} [input.floorY=0] canonical f32 floor height (diagnostic only)
 * @param {object|null} [input.priorPublication=null] retained on reject
 */
export function publishFloorFilmVolume(input = {}) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('invalid-input', null);
  }
  const prior = validatePrior(input.priorPublication);
  if (prior === undefined) return fail('invalid-prior-publication', null);

  const cellSizeM = input.cellSizeM;
  const maxCells = input.maxCells;
  const floorY = input.floorY === undefined ? 0 : input.floorY;
  if (!canonicalFinite(cellSizeM) || !(cellSizeM >= MIN_NORMAL) || !(cellSizeM <= MAX_LOCAL_M)
    || !Number.isInteger(maxCells) || maxCells < 0 || maxCells > MAX_CELLS
    || !canonicalFinite(floorY) || Math.abs(floorY) > MAX_LOCAL_M) {
    return fail('invalid-metrics', prior);
  }

  const rawSamples = input.samples;
  if (rawSamples == null || typeof rawSamples[Symbol.iterator] !== 'function') {
    return fail('invalid-samples', prior);
  }
  const collected = collectSamplesBounded(rawSamples, MAX_SAMPLES, prior);
  if (!collected.ok) return collected;
  const samples = collected.samples;

  const seenIds = new Set();
  const ordered = [];
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    if (sample == null || typeof sample !== 'object' || Array.isArray(sample)) {
      return fail('invalid-sample', prior);
    }
    const { id, x, z, volumeM3, owner } = sample;
    if (!(typeof id === 'string' || typeof id === 'number')
      || (typeof id === 'number' && (!Number.isFinite(id) || Object.is(id, -0)))) {
      return fail('invalid-sample-id', prior);
    }
    if (seenIds.has(id)) return fail('duplicate-sample-id', prior);
    seenIds.add(id);

    // cap/coarse are prior-owner provenance labels only; they do not by themselves
    // prevent double-render. Future publishers must atomically retire samples from
    // old geometry when transferring ownership.
    if (owner !== OWNER_CAP && owner !== OWNER_COARSE) {
      if (owner == null) return fail('missing-owner', prior);
      if (Array.isArray(owner) || (typeof owner === 'string' && owner.includes('|'))
        || (owner && typeof owner === 'object'
          && Object.prototype.hasOwnProperty.call(owner, OWNER_CAP)
          && Object.prototype.hasOwnProperty.call(owner, OWNER_COARSE)
          && owner.cap && owner.coarse)) {
        return fail('cap-coarse-double-count', prior);
      }
      return fail('invalid-owner', prior);
    }
    if (sample.owners != null || sample.capOwner != null || sample.coarseOwner != null
      || (sample.cap === true && sample.coarse === true)) {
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
    ordered.push(Object.freeze({
      id, x, z, volumeM3: +volumeM3, owner, order: i,
    }));
  }

  ordered.sort((a, b) => {
    const byId = compareIds(a.id, b.id);
    return byId !== 0 ? byId : a.order - b.order;
  });

  const areaM2 = cellSizeM * cellSizeM;
  if (!(areaM2 > 0) || !Number.isFinite(areaM2)) return fail('invalid-metrics', prior);

  /** @type {Map<string, {ix:number, iz:number, volumeM3:number, owner:string, sampleIds:any[]}>} */
  const cells = new Map();
  let admittedVolumeM3 = 0;

  for (const sample of ordered) {
    const ix = cellIndex(sample.x, cellSizeM);
    const iz = cellIndex(sample.z, cellSizeM);
    if (ix == null || iz == null) return fail('cell-index-overflow', prior);
    const key = `${ix},${iz}`;
    let cell = cells.get(key);
    if (!cell) {
      if (cells.size >= maxCells) return fail('cell-capacity', prior);
      cell = { ix, iz, volumeM3: 0, owner: sample.owner, sampleIds: [] };
      cells.set(key, cell);
    } else if (cell.owner !== sample.owner) {
      // Same sparse cell cannot host both cap and coarse ownership at once.
      return fail('cap-coarse-double-count', prior);
    }
    const next = cell.volumeM3 + sample.volumeM3;
    const admitted = admittedVolumeM3 + sample.volumeM3;
    if (!Number.isFinite(next) || !Number.isFinite(admitted)
      || next > MAX_VOLUME_M3 * MAX_SAMPLES || admitted > MAX_VOLUME_M3 * MAX_SAMPLES) {
      return fail('volume-overflow', prior);
    }
    cell.volumeM3 = next;
    cell.sampleIds.push(sample.id);
    admittedVolumeM3 = admitted;
  }

  const publishedCells = [...cells.values()]
    .sort((a, b) => a.iz - b.iz || a.ix - b.ix)
    .map(cell => {
      const thicknessM = cell.volumeM3 / areaM2;
      if (!Number.isFinite(thicknessM) || !(thicknessM >= 0)) {
        return null;
      }
      // Conserved identity: area * thickness recovers the accumulated volume lane.
      const conserved = areaM2 * thicknessM;
      if (!Number.isFinite(conserved)
        || Math.abs(conserved - cell.volumeM3) > Math.max(1e-18, 8 * Number.EPSILON * Math.abs(cell.volumeM3))) {
        return null;
      }
      return Object.freeze({
        ix: cell.ix,
        iz: cell.iz,
        owner: cell.owner,
        volumeM3: cell.volumeM3,
        areaM2,
        thicknessM,
        sampleIds: Object.freeze(cell.sampleIds.slice()),
      });
    });

  if (publishedCells.some(cell => cell == null)) return fail('thickness-overflow', prior);

  const checkSum = publishedCells.reduce((sum, cell) => sum + cell.volumeM3, 0);
  if (!Number.isFinite(checkSum)
    || Math.abs(checkSum - admittedVolumeM3) > Math.max(1e-18, 8 * Number.EPSILON * Math.abs(admittedVolumeM3))) {
    return fail('volume-accounting', prior);
  }

  const publication = Object.freeze({
    cellSizeM,
    floorY,
    maxCells,
    cellCount: publishedCells.length,
    sampleCount: ordered.length,
    admittedVolumeM3,
    areaM2,
    cells: Object.freeze(publishedCells),
  });

  return Object.freeze({
    ok: true,
    reason: null,
    publication,
  });
}

export const FLOOR_FILM_OWNER = Object.freeze({
  CAP: OWNER_CAP,
  COARSE: OWNER_COARSE,
});

export const FLOOR_FILM_MAX_SAMPLES = MAX_SAMPLES;
