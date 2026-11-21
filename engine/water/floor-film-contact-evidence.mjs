/**
 * Floor-film input eligibility boundary against the actual contact solver path.
 *
 * Trace: resolveLiquidWorldContact (WGSL) writes only GlassContactResult
 * {position, velocity, ok, work}. commitMotion publishes positions/velocities.
 * motionStatus is aggregate 16 B (fail, work sum, unresolved, reserved).
 * No trusted per-particle floor-contact lane exists in the committed packet.
 *
 * Therefore this module does not invent eligibleTransfers from proximity,
 * forced particle indices (e.g. probe p2), or wetting. Wetting stays a
 * separate explicit policy outside contact eligibility. Contact ≠ retained film.
 */

export const FLOOR_FILM_CONTACT_STATUS_BYTES = 16;

/** Aggregate motionStatus words after predict/commit (liquid-motion.wgsl). */
export const FLOOR_FILM_CONTACT_STATUS = Object.freeze({
  FAIL: 0,
  WORK: 1,
  UNRESOLVED: 2,
  RESERVED: 3,
});

/**
 * Exact emit point where a future committed per-particle floor-contact bit
 * would have to be written. Not present in current GlassContactResult /
 * published particle buffers.
 */
export const FLOOR_FILM_CONTACT_EMIT = Object.freeze({
  resolve: 'shaders/compute/liquid-glass-contact.wgsl::resolveLiquidWorldContact',
  applyFloor: 'shaders/compute/liquid-glass-contact.wgsl::glassApplyFloorContact',
  remainingTimeCcd: 'shaders/compute/liquid-glass-contact.wgsl::glassResolveRemainingTime',
  finalManifoldGate: 'shaders/compute/liquid-glass-contact.wgsl::liquidWorldProjectFinalVelocity',
  predict: 'shaders/compute/liquid-motion.wgsl::predictLiquid',
  commit: 'shaders/compute/liquid-motion.wgsl::commitMotion',
  cpuOracleFloorKind: 'engine/water/rotating-contact-response.mjs::applyFloor (kind:floor return only)',
});

/**
 * Fields a future committed floor-contact packet must carry for deterministic
 * ledger pairing. Absent today — do not fabricate them from clearance.
 */
export const FLOOR_FILM_CONTACT_REQUIRED_PACKET = Object.freeze([
  'revision',
  'sceneId',
  'pose',
  'step',
  'count',
  'particleFloorContactBits', // length === count; 1 only after trusted floor apply
  'status', // 16 B aggregate; status[FAIL]===0 required before accept
]);

/** Physical gates already enforced by the solver; none grant film eligibility. */
export const FLOOR_FILM_CONTACT_PHYSICAL_GATES = Object.freeze({
  floorPacket: 'glassFloorPacketValid / validateLiquidFloorPacket (height + exact 0/1 flags)',
  initialOverlap: 'glassFloorClearance(start) >= -tolerance before CCD',
  ccdApply: 'glassApplyFloorContact on floor TOI / post-glass clearance <= tolerance',
  finalManifold: 'abs(floorClearance) <= tolerance*8 projects velocity only',
  rollback: 'status[FAIL]|status[UNRESOLVED] => commitMotion republishes prior poses',
  cpuOracle: 'rotating-contact-response contacts[].kind===\'floor\' is per-call, not committed GPU',
});

const f32 = Math.fround;

function fail(reason, extras = {}) {
  return Object.freeze({
    ok: false,
    reason,
    eligibleTransfers: Object.freeze([]),
    wettingPolicy: null,
    ...extras,
  });
}

function samePose(a, b) {
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  for (const k of ['x', 'y', 'z', 'qx', 'qy', 'qz', 'qw']) {
    if (typeof a[k] !== 'number' || typeof b[k] !== 'number') return false;
    if (f32(a[k]) !== f32(b[k])) return false;
  }
  return true;
}

/**
 * Resolve floor-film contact eligibility for the transfer ledger.
 *
 * @param {object} [input]
 * @param {Iterable|{length:number}|null} [input.eligibleTransfers] already-explicit ledger records only
 * @param {object|null} [input.wettingPolicy] recorded separately; never creates transfers
 * @param {boolean} [input.proximityEligible]
 * @param {*} [input.clearanceGate]
 * @param {Iterable|Array|null} [input.forcedIndices]
 * @param {boolean} [input.wettingEligible]
 * @param {object|null} [input.committedFloorContacts] claimed committed packet (currently absent ABI)
 * @param {object|null} [input.ledgerFrame] {revision,sceneId,pose,step,count}
 * @returns {Readonly<{ok:boolean,reason:string,eligibleTransfers:ReadonlyArray,wettingPolicy:*}>}
 */
export function resolveFloorFilmContactEligibility(input = {}) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('invalid-input');
  }

  // Wetting is never an eligibility source; record it only when explicit.
  if (input.wettingEligible === true) {
    return fail('wetting-eligibility-forbidden', {
      wettingPolicy: input.wettingPolicy ?? null,
    });
  }
  if (input.proximityEligible === true || input.clearanceGate != null) {
    return fail('proximity-eligibility-forbidden');
  }
  if (input.forcedIndices != null) {
    return fail('forced-index-eligibility-forbidden');
  }

  if (input.committedFloorContacts != null) {
    const packet = input.committedFloorContacts;
    if (typeof packet !== 'object' || Array.isArray(packet)) {
      return fail('invalid-committed-floor-contacts');
    }
    // Current committed motion ABI has no particleFloorContactBits lane.
    if (!Array.isArray(packet.particleFloorContactBits)
      && !(packet.particleFloorContactBits instanceof Uint8Array)
      && !(packet.particleFloorContactBits instanceof Uint32Array)) {
      return fail('committed-floor-contact-emit-absent', {
        emit: FLOOR_FILM_CONTACT_EMIT,
        required: FLOOR_FILM_CONTACT_REQUIRED_PACKET,
      });
    }
    const bits = packet.particleFloorContactBits;
    const count = packet.count;
    if (!Number.isInteger(count) || count < 0 || bits.length !== count) {
      return fail('committed-floor-contact-count-mismatch');
    }
    const status = packet.status;
    if (!(status instanceof Uint32Array) || status.byteLength < FLOOR_FILM_CONTACT_STATUS_BYTES) {
      return fail('committed-floor-contact-status-missing');
    }
    if (status[FLOOR_FILM_CONTACT_STATUS.FAIL] !== 0
      || status[FLOOR_FILM_CONTACT_STATUS.UNRESOLVED] !== 0) {
      return fail('committed-floor-contact-rolled-back');
    }
    const frame = input.ledgerFrame;
    if (frame == null || typeof frame !== 'object') {
      return fail('missing-ledger-frame');
    }
    if (frame.revision !== packet.revision
      || frame.sceneId !== packet.sceneId
      || frame.step !== packet.step
      || frame.count !== packet.count
      || !samePose(frame.pose, packet.pose)) {
      return fail('step-count-pose-mismatch');
    }
    // Bits present would enable pairing — but production shaders never write them.
    // Refuse silent acceptance of forged bits without a trusted producer marker.
    if (packet.trustedProducer !== FLOOR_FILM_CONTACT_EMIT.resolve) {
      return fail('untrusted-floor-contact-producer', {
        emit: FLOOR_FILM_CONTACT_EMIT,
      });
    }
    return fail('committed-floor-contact-emit-absent', {
      emit: FLOOR_FILM_CONTACT_EMIT,
      note: 'trusted producer marker alone does not create GPU emit',
    });
  }

  // Pass through only already-explicit ledger eligibility; never invent IDs.
  if (input.eligibleTransfers != null) {
    const out = [];
    try {
      for (const row of input.eligibleTransfers) {
        if (row == null || typeof row !== 'object'
          || (typeof row.id !== 'string' && typeof row.id !== 'number')
          || (row.from !== 'coarse' && row.from !== 'cap')) {
          return fail('invalid-explicit-transfer');
        }
        out.push(Object.freeze({ id: row.id, from: row.from }));
      }
    } catch {
      return fail('transfer-iterator-error');
    }
    return Object.freeze({
      ok: true,
      reason: 'explicit-transfers-passthrough',
      eligibleTransfers: Object.freeze(out),
      wettingPolicy: input.wettingPolicy ?? null,
    });
  }

  return Object.freeze({
    ok: true,
    reason: 'no-committed-floor-contact-emit',
    eligibleTransfers: Object.freeze([]),
    wettingPolicy: input.wettingPolicy ?? null,
    emit: FLOOR_FILM_CONTACT_EMIT,
    requiredPacket: FLOOR_FILM_CONTACT_REQUIRED_PACKET,
    physicalGates: FLOOR_FILM_CONTACT_PHYSICAL_GATES,
  });
}
