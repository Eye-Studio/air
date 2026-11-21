/**
 * Floor-film input eligibility boundary against the actual contact solver path.
 *
 * Trace: resolveLiquidWorldContact publishes GlassContactResult.floorContact only
 * after a trusted floor apply latch. Opt-in assembled liquid-motion may OR that
 * into floorContactBits and clear bits on commitMotion fail/rollback.
 * Aggregate motionStatus remains 16 B (fail, work sum, unresolved, reserved).
 *
 * Contact bits alone never create film transfers. Explicit retention policy plus
 * committed same-step packet state are required. Wetting stays separate.
 *
 * Particle slot → volume/sample ownership is NOT issued here: LiquidFluidGpu has
 * dense index slots and opt-in contact bits only; no removal or per-slot volume
 * ownership API. See FLOOR_FILM_PARTICLE_SLOT_PRODUCER / resolveFloorFilmSlotVolumeOwnership.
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
 * Exact emit points for committed per-particle floor-contact bits.
 * Bits are written only on the opt-in assembled motion path.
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
 * Fields a committed floor-contact packet must carry for deterministic
 * ledger pairing. Do not fabricate them from clearance.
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

/**
 * Explicit film retention dispositions. Contact success never implies retain.
 * in-flight rejects the whole handoff (evidence not same-step committed).
 */
export const FLOOR_FILM_CONTACT_RETENTION = Object.freeze({
  RETAIN: 'retain',
  BOUNCE: 'bounce',
  IN_FLIGHT: 'in-flight',
});

/**
 * Actual glass fluid producer seam for opt-in retained-film slot ownership.
 * Inspected against rhi/liquid-fluid-gpu.mjs + liquid-motion.wgsl lifecycle.
 * Not a mock certificate and not permission to invent sample volumes.
 */
export const FLOOR_FILM_PARTICLE_SLOT_PRODUCER = Object.freeze({
  owner: 'rhi/liquid-fluid-gpu.mjs::LiquidFluidGpu',
  contactEmit: FLOOR_FILM_CONTACT_EMIT.predict,
  slotIdentity: 'dense-index-0..count-1',
  slotStability: 'stable-until-upload-or-dispose',
  floorContactBitsBinding: 8,
  storageBindingBudget: 'opt-in evidence already uses binding 8; default ABI remains 0..7',
  authoritativeVolumeApi: null,
  removalApi: null,
  volumeNote: 'density.mass/restDensity are per-step uniforms only; not retained per-slot ownership',
  removalNote: 'count changes only via upload(); no remove/retire/compact particle API',
  opticalNote: 'render-mask w=0 / transfer ledger ids are optical; they do not retire fluid mass',
  invalidation: Object.freeze([
    'upload', // revision++; count may change; prior dense identity ends
    'dispose',
    'commitMotion-status-fail', // clears floorContactBits; no reuse after rollback
  ]),
  constraints: Object.freeze([
    'No per-slot volume buffer on the fluid owner',
    'No GPU particle-removal / mass-retirement path for film transfer',
    'No per-frame particle readback in normal stepping',
    'Retention policy id/from are optical coarse|cap ledger ids, not solver volume certificates',
    'Contact bits record successful floor apply only; bits ≠ owned film volume',
  ]),
});

const TRUSTED_PRODUCERS = new Set([
  FLOOR_FILM_CONTACT_EMIT.resolve,
  FLOOR_FILM_CONTACT_EMIT.predict,
]);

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

function bitAt(bits, index) {
  const value = bits[index];
  return value !== 0 && value !== false && value != null;
}

function validateRetentionPolicy(policy, packet, wettingPolicy) {
  if (policy == null || typeof policy !== 'object' || Array.isArray(policy)) {
    return fail('retention-policy-required', { wettingPolicy });
  }
  const decisions = policy.decisions;
  if (decisions == null || typeof decisions[Symbol.iterator] !== 'function') {
    return fail('retention-policy-required', { wettingPolicy });
  }

  const count = packet.count;
  const bits = packet.particleFloorContactBits;
  const seenIndex = new Set();
  const seenIds = new Set();
  const transfers = [];
  let decisionCount = 0;

  try {
    for (const row of decisions) {
      decisionCount += 1;
      if (decisionCount > count + 1) {
        return fail('retention-policy-capacity', { wettingPolicy });
      }
      if (row == null || typeof row !== 'object' || Array.isArray(row)) {
        return fail('invalid-retention-decision', { wettingPolicy });
      }
      // Refuse mock solver-volume claims: fluid owner has no removal/volume API.
      if (row.volumeFrom === 'solver-slot'
        || row.claimSolverVolume === true
        || row.solverSlotVolume === true
        || row.authoritativeVolumeM3 != null
        || row.sampleFromParticle === true) {
        return fail('solver-slot-volume-ownership-unavailable', {
          wettingPolicy,
          producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
        });
      }
      const { particleIndex, disposition, id, from } = row;
      if (!Number.isInteger(particleIndex) || particleIndex < 0 || particleIndex >= count) {
        return fail('retention-particle-out-of-bounds', { wettingPolicy });
      }
      if (seenIndex.has(particleIndex)) {
        return fail('duplicate-retention-particle', { wettingPolicy });
      }
      seenIndex.add(particleIndex);

      if (disposition === FLOOR_FILM_CONTACT_RETENTION.IN_FLIGHT
        || disposition === 'inFlight') {
        return fail('contact-evidence-in-flight', { wettingPolicy });
      }

      const contacted = bitAt(bits, particleIndex);
      if (disposition === FLOOR_FILM_CONTACT_RETENTION.BOUNCE) {
        if (!contacted) {
          return fail('bounce-without-contact', { wettingPolicy });
        }
        continue;
      }
      if (disposition !== FLOOR_FILM_CONTACT_RETENTION.RETAIN) {
        return fail('invalid-retention-disposition', { wettingPolicy });
      }
      if (!contacted) {
        return fail('retention-without-contact', { wettingPolicy });
      }
      if (!(typeof id === 'string' || typeof id === 'number')
        || (typeof id === 'number' && (!Number.isFinite(id) || Object.is(id, -0)))) {
        return fail('invalid-retention-transfer-id', { wettingPolicy });
      }
      if (from !== 'coarse' && from !== 'cap') {
        return fail('invalid-retention-transfer-source', { wettingPolicy });
      }
      if (seenIds.has(id)) {
        return fail('duplicate-retention-transfer-id', { wettingPolicy });
      }
      seenIds.add(id);
      // Optical ledger eligibility only — not a solver mass/volume certificate.
      transfers.push(Object.freeze({ id, from }));
    }
  } catch {
    return fail('retention-policy-iterator-error', { wettingPolicy });
  }

  return Object.freeze({
    ok: true,
    reason: 'committed-retained-floor-contact',
    eligibleTransfers: Object.freeze(transfers),
    wettingPolicy,
    retainedCount: transfers.length,
    contactStep: packet.step,
    contactRevision: packet.revision,
    solverSlotVolumeOwnership: false,
    producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
  });
}

/**
 * Inspect whether the glass fluid owner can issue stable slot→volume/sample
 * ownership for retained film. Reports the real producer seam; never synthesizes
 * samples, volumes, or removal certificates.
 *
 * @param {object} [input]
 * @param {object|null} [input.particleSlotLifecycle] opt-in LiquidFluidGpu descriptor
 * @param {boolean} [input.floorContactEvidence]
 * @returns {Readonly<{ok:boolean,reason:string,ownership:null,producer:object,lifecycle:?object}>}
 */
export function resolveFloorFilmSlotVolumeOwnership(input = {}) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    return Object.freeze({
      ok: false,
      reason: 'invalid-input',
      ownership: null,
      eligibleSamples: Object.freeze([]),
      producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
      lifecycle: null,
    });
  }
  if (input.inventSamples === true
    || input.inferVolumeFromMass === true
    || input.syntheticSamples != null
    || input.readbackParticles === true) {
    return Object.freeze({
      ok: false,
      reason: 'synthetic-slot-volume-forbidden',
      ownership: null,
      eligibleSamples: Object.freeze([]),
      producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
      lifecycle: null,
    });
  }

  const life = input.particleSlotLifecycle;
  let lifecycle = null;
  if (life != null) {
    if (typeof life !== 'object' || Array.isArray(life)) {
      return Object.freeze({
        ok: false,
        reason: 'invalid-particle-slot-lifecycle',
        ownership: null,
        eligibleSamples: Object.freeze([]),
        producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
        lifecycle: null,
      });
    }
    lifecycle = Object.freeze({
      revision: life.revision,
      count: life.count,
      capacity: life.capacity,
      slotIdentity: life.slotIdentity ?? null,
      floorContactEvidence: life.floorContactEvidence === true,
      authoritativeVolumeApi: life.authoritativeVolumeApi ?? null,
      removalApi: life.removalApi ?? null,
      generation: life.generation ?? null,
    });
  } else if (input.floorContactEvidence === true) {
    lifecycle = Object.freeze({
      floorContactEvidence: true,
      authoritativeVolumeApi: null,
      removalApi: null,
      slotIdentity: FLOOR_FILM_PARTICLE_SLOT_PRODUCER.slotIdentity,
    });
  }

  const hasRemoval = lifecycle?.removalApi != null
    && lifecycle.removalApi !== false
    && lifecycle.removalApi !== null;
  const hasVolume = lifecycle?.authoritativeVolumeApi != null
    && lifecycle.authoritativeVolumeApi !== false
    && lifecycle.authoritativeVolumeApi !== null;
  if (hasRemoval && hasVolume) {
    // No current producer returns both; keep fail-closed if a forged descriptor claims them.
    return Object.freeze({
      ok: false,
      reason: 'solver-slot-volume-ownership-unverified',
      ownership: null,
      eligibleSamples: Object.freeze([]),
      producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
      lifecycle,
      note: 'Fluid owner must expose verified removal+volume APIs before sample issuance',
    });
  }

  return Object.freeze({
    ok: false,
    reason: 'solver-slot-volume-ownership-unavailable',
    ownership: null,
    eligibleSamples: Object.freeze([]),
    producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
    lifecycle,
  });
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
 * @param {object|null} [input.committedFloorContacts] committed same-step contact packet
 * @param {object|null} [input.retentionPolicy] explicit {decisions:[{particleIndex,disposition,id?,from?}]}
 * @param {object|null} [input.ledgerFrame] {revision,sceneId,pose,step,count}
 * @param {object|null} [input.priorContactEvidence] previously consumed {revision,step}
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
  if (input.claimSolverSlotVolume === true
    || input.solverSlotVolumeOwnership === true
    || input.inferVolumeFromMass === true) {
    return fail('solver-slot-volume-ownership-unavailable', {
      wettingPolicy: input.wettingPolicy ?? null,
      producer: FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
    });
  }

  if (input.committedFloorContacts != null) {
    const packet = input.committedFloorContacts;
    if (typeof packet !== 'object' || Array.isArray(packet)) {
      return fail('invalid-committed-floor-contacts');
    }
    // Opt-in assembled motion publishes particleFloorContactBits; absent lane cannot pair.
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
    if (!Number.isInteger(packet.step) || packet.step < 0) {
      return fail('invalid-contact-step');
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
    if (!TRUSTED_PRODUCERS.has(packet.trustedProducer)) {
      return fail('untrusted-floor-contact-producer', {
        emit: FLOOR_FILM_CONTACT_EMIT,
      });
    }

    const priorEvidence = input.priorContactEvidence ?? null;
    if (priorEvidence != null) {
      if (typeof priorEvidence !== 'object' || Array.isArray(priorEvidence)) {
        return fail('invalid-prior-contact-evidence');
      }
      if (priorEvidence.revision === packet.revision
        && priorEvidence.step === packet.step) {
        return fail('replayed-contact-evidence');
      }
    }

    // Contacts alone never qualify: retention policy is a required separate input.
    if (input.retentionPolicy == null) {
      return fail('retention-policy-required', {
        wettingPolicy: input.wettingPolicy ?? null,
        note: 'particleFloorContactBits record contact only; film retention is explicit',
      });
    }
    return validateRetentionPolicy(
      input.retentionPolicy,
      packet,
      input.wettingPolicy ?? null,
    );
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
