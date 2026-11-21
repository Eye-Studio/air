/** Pure glass-pour floor publication classifier for the production diagnostic.
 * Asserts only witnesses already owned by the pour GPU page: particle floor
 * counts, co-located committed field samples outside the posed vessel, feedback
 * decode/rejection, independently known expected clock/nodes and optional domain
 * overflow estimates. Not rendered-puddle, mass, image or frame-timing proof.
 */

export const POUR_FLOOR_CLASSES = Object.freeze({
  COMMITTED_FRESH_FINITE_FLOOR: 'committed-fresh-finite-floor-geometry',
  PARTIAL_OR_STALE: 'partial-or-stale-publication',
  OVERFLOW: 'overflow',
  DEFERRED_WORK: 'deferred-work',
  ZERO_FLOOR_WITNESS: 'zero-floor-witness',
});

/** Geometric floor contact tolerance matching the pour diagnostic census (meters). */
export const GEOMETRIC_FLOOR_TOLERANCE = 1e-4;

export const CLOCK_FRESHNESS = Object.freeze({
  FRESH: 'fresh',
  STALE: 'stale',
  UNKNOWN: 'unknown',
});

const CLASSES = new Set(Object.values(POUR_FLOOR_CLASSES));

function requireNonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer`);
  return value;
}

function requireFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
  return value;
}

function optionalNonNegativeInteger(value, name) {
  if (value === undefined || value === null) return null;
  return requireNonNegativeInteger(value, name);
}

/** Copy raw diagnostic counts without interpreting success or inventing zeros. */
export function preserveGlassPourFloorRawCounts(witness) {
  if (!witness || typeof witness !== 'object') throw new TypeError('floor witness required');
  return Object.freeze({
    onFloor: requireNonNegativeInteger(witness.onFloor, 'onFloor'),
    inVessel: optionalNonNegativeInteger(witness.inVessel, 'inVessel'),
    occupiedNodes: optionalNonNegativeInteger(witness.occupiedNodes, 'occupiedNodes'),
    centersUnderIso: optionalNonNegativeInteger(witness.centersUnderIso, 'centersUnderIso'),
    outsideVesselOnFloor: optionalNonNegativeInteger(witness.outsideVesselOnFloor, 'outsideVesselOnFloor'),
    colocatedOutsideVesselFloorBelowIso: optionalNonNegativeInteger(
      witness.colocatedOutsideVesselFloorBelowIso, 'colocatedOutsideVesselFloorBelowIso'),
    nodeCount: optionalNonNegativeInteger(witness.nodeCount, 'nodeCount'),
    finiteNodes: optionalNonNegativeInteger(witness.finiteNodes, 'finiteNodes'),
    writtenNodes: optionalNonNegativeInteger(witness.writtenNodes, 'writtenNodes'),
    surfaceFlags: optionalNonNegativeInteger(witness.surfaceFlags, 'surfaceFlags'),
    rootFlags: optionalNonNegativeInteger(witness.rootFlags, 'rootFlags'),
    clock: witness.clock === undefined || witness.clock === null ? null : requireFiniteNumber(witness.clock, 'clock'),
    expectedClock: witness.expectedClock === undefined || witness.expectedClock === null ? null
      : requireFiniteNumber(witness.expectedClock, 'expectedClock'),
    approximateMinimumNodes: optionalNonNegativeInteger(
      witness.approximateMinimumNodes, 'approximateMinimumNodes'),
    nodeCapacity: optionalNonNegativeInteger(witness.nodeCapacity, 'nodeCapacity'),
    deferredWork: witness.deferredWork === true,
  });
}

function domainOverflows(raw) {
  return raw.approximateMinimumNodes !== null && raw.nodeCapacity !== null
    && raw.approximateMinimumNodes > raw.nodeCapacity;
}

function publicationRejected(raw) {
  return (raw.surfaceFlags ?? 0) !== 0 || (raw.rootFlags ?? 0) !== 0;
}

function publicationIncomplete(raw) {
  return raw.writtenNodes !== null && raw.nodeCount !== null && raw.writtenNodes !== raw.nodeCount;
}

function geometryFinite(raw) {
  return raw.nodeCount !== null && raw.finiteNodes !== null
    && raw.nodeCount > 0 && raw.finiteNodes === raw.nodeCount;
}

/** Independent expected clock/generation only; missing expected is unknown, never a match. */
export function classifyClockFreshness(raw) {
  if (raw.clock === null || raw.expectedClock === null) return CLOCK_FRESHNESS.UNKNOWN;
  const tol = Math.max(1e-9, Math.abs(raw.expectedClock) * 2 ** -20);
  return Math.abs(raw.clock - raw.expectedClock) <= tol ? CLOCK_FRESHNESS.FRESH : CLOCK_FRESHNESS.STALE;
}

function clockFresh(raw) {
  return classifyClockFreshness(raw) === CLOCK_FRESHNESS.FRESH;
}

/** Spill geometry requires a positive co-located outside-vessel floor field sample below iso. */
function hasColocatedOutsideVesselFloorField(raw) {
  return raw.colocatedOutsideVesselFloorBelowIso !== null
    && raw.colocatedOutsideVesselFloorBelowIso > 0;
}

/**
 * Classify one pour-floor witness snapshot (not pour completion).
 * Priority: overflow → deferred → partial/stale → zero floor → committed fresh.
 */
export function classifyGlassPourFloorWitness(witness) {
  const raw = preserveGlassPourFloorRawCounts(witness);
  const freshness = classifyClockFreshness(raw);
  let kind;
  if (domainOverflows(raw)) kind = POUR_FLOOR_CLASSES.OVERFLOW;
  else if (raw.deferredWork || publicationIncomplete(raw)) kind = POUR_FLOOR_CLASSES.DEFERRED_WORK;
  else if (publicationRejected(raw) || freshness !== CLOCK_FRESHNESS.FRESH || !geometryFinite(raw)
    || (raw.onFloor > 0 && !hasColocatedOutsideVesselFloorField(raw))) {
    kind = POUR_FLOOR_CLASSES.PARTIAL_OR_STALE;
  } else if (raw.onFloor === 0) kind = POUR_FLOOR_CLASSES.ZERO_FLOOR_WITNESS;
  else kind = POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR;

  return Object.freeze({
    kind,
    raw,
    freshness,
    committedFreshFiniteGeometry: kind === POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR,
    scope: 'Checkpoint floor+field publication witnesses only; not pour completion, puddle, mass, image or FPS proof',
  });
}

/** Causality: geometry success needs outside-vessel co-located field below iso and known-fresh finite commit. */
export function assertGlassPourFloorCausality(classification) {
  if (!classification || !CLASSES.has(classification.kind)) {
    throw new TypeError('classification required');
  }
  const { kind, raw } = classification;
  if (kind === POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR) {
    if (!(raw.onFloor > 0)) throw new Error('committed fresh floor geometry requires onFloor > 0');
    if (!hasColocatedOutsideVesselFloorField(raw)) {
      throw new Error('committed fresh floor geometry requires colocated outside-vessel floor field below iso');
    }
    if (!geometryFinite(raw)) throw new Error('committed fresh floor geometry requires finite published nodes');
    if (!clockFresh(raw)) {
      throw new Error('committed fresh floor geometry requires independently known matching published clock');
    }
    if (publicationRejected(raw) || publicationIncomplete(raw) || domainOverflows(raw) || raw.deferredWork) {
      throw new Error('committed fresh floor geometry forbids rejection, incompleteness or overflow');
    }
    return;
  }
  if (kind === POUR_FLOOR_CLASSES.ZERO_FLOOR_WITNESS && raw.onFloor !== 0) {
    throw new Error('zero-floor class requires onFloor === 0');
  }
  if (kind === POUR_FLOOR_CLASSES.OVERFLOW && !domainOverflows(raw)) {
    throw new Error('overflow class requires approximateMinimumNodes > nodeCapacity');
  }
  if (kind === POUR_FLOOR_CLASSES.DEFERRED_WORK && !raw.deferredWork && !publicationIncomplete(raw)) {
    throw new Error('deferred-work class requires incomplete writes or an explicit deferred flag');
  }
  if (raw.onFloor > 0 && kind === POUR_FLOOR_CLASSES.ZERO_FLOOR_WITNESS) {
    throw new Error('positive onFloor cannot classify as zero-floor witness');
  }
}

/**
 * Pour completion is separate from one checkpoint geometry class.
 * Requires finished trajectory, committed-fresh geometry, and no latched publication failure.
 */
export function assessGlassPourCompletion({
  trajectoryComplete = false,
  classification = null,
  failureLatched = false,
} = {}) {
  const geometryCommittedFresh = classification?.kind === POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR
    && classification?.committedFreshFiniteGeometry === true;
  return Object.freeze({
    trajectoryComplete: trajectoryComplete === true,
    geometryCommittedFresh,
    failureLatched: failureLatched === true,
    pourComplete: trajectoryComplete === true && geometryCommittedFresh && failureLatched !== true,
    scope: 'Pour completion is not a single checkpoint label; requires finished trajectory plus committed-fresh floor geometry',
  });
}

/** Latch the first terminal publication failure; later retained views cannot clear it. */
export function createGlassPourFloorFailureLatch() {
  let latched = null;
  return Object.freeze({
    observe(classification) {
      if (!classification || !CLASSES.has(classification.kind)) throw new TypeError('classification required');
      const terminal = classification.kind === POUR_FLOOR_CLASSES.OVERFLOW
        || classification.kind === POUR_FLOOR_CLASSES.PARTIAL_OR_STALE
        || classification.kind === POUR_FLOOR_CLASSES.DEFERRED_WORK;
      if (terminal && !latched) {
        latched = Object.freeze({
          kind: classification.kind,
          raw: classification.raw,
          scope: 'Latched pour-floor publication failure; retained coherent views do not clear it',
        });
      }
      return this.snapshot(classification);
    },
    snapshot(classification = null) {
      return Object.freeze({
        latched: latched !== null,
        failure: latched,
        current: classification || null,
        acceptsCommittedFresh: latched === null
          && classification?.kind === POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR,
      });
    },
  });
}
