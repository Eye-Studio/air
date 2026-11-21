/**
 * Portable WebGPU RHI owner for one combined GPU liquid substep
 * (motion + density iterations + frame bridge + vessel commit).
 * Schedules shared contact/motion/density/frame WGSL; not surface/optics/runtime acceptance.
 */

import { validateLiquidFloorPacket } from '../engine/water/floor-packet.mjs';
import { normalizePressureStrength } from '../engine/water/pbf-pressure.mjs';
import { packSurfaceEnergyParameters } from '../engine/water/surface-energy-reference.mjs';
import { createLiquidCapillaryGpu } from './liquid-capillary-gpu.mjs';
import {
  FLOOR_FILM_PACKET_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_ENABLE,
  packFloorFilmDepositFieldParams,
  packFloorFilmThicknessPacket,
} from './liquid-floor-film-publication-gpu.mjs';

const MOTION_ENTRIES = Object.freeze([
  'clearMotion',
  'predictLiquid',
  'commitMotion',
]);

const DENSITY_ENTRIES = Object.freeze([
  'clearCells',
  'buildCells',
  'densityLambda',
  'projectPositions',
  'commitPositions',
]);

const FRAME_ENTRIES = Object.freeze([
  'clearFrame',
  'foldMotion',
  'foldDensity',
  'prepareCorrection',
  'reconstructVelocity',
  'commitFrame',
  'prepareVesselFrame',
  'commitVesselFrame',
  'validateVesselCommit',
]);

const WORKGROUP = 64;
const MAX_FRAME_SUBSTEPS = 16;
const ROOT_ENTRIES = Object.freeze(['validateRootPublication', 'publishRoot']);
const MOTION_PARAMS_BYTES = 128;
const DENSITY_PARAMS_BYTES = 32;
const PARAMS_FLOATS = 28;
const STATUS_BYTES = 528;
const STATUS_MOTION_OFFSET = 512;
const STATUS_DENSITY_OFFSET = 256;
const STATUS_SLICE_BYTES = 16;
const VEC4_BYTES = 16;
const U32_BYTES = 4;
const VESSEL_FLOATS = 12;
const VESSEL_BYTES = 48;
const MAX_LOCAL_ABS = 4096;
const MAX_CAPACITY = 8192;
const MAX_BUCKETS = 65536;
const MAX_ANGULAR_PATH = Math.fround(Math.PI / 2);
const DEFAULT_SHADER_STAGE_COMPUTE = 4;
const DEFAULT_BUFFER_USAGE = Object.freeze({
  MAP_READ: 0x0001,
  MAP_WRITE: 0x0002,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  INDEX: 0x0010,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  INDIRECT: 0x0100,
  QUERY_RESOLVE: 0x0200,
});

function resolveComputeStage(options) {
  if (options.shaderStageCompute != null) return options.shaderStageCompute | 0;
  const stage = globalThis.GPUShaderStage?.COMPUTE;
  return stage == null ? DEFAULT_SHADER_STAGE_COMPUTE : stage;
}

function resolveBufferUsage(options) {
  if (options.bufferUsage) return options.bufferUsage;
  return globalThis.GPUBufferUsage ?? DEFAULT_BUFFER_USAGE;
}

function assertPositiveInt(value, name, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${name} must be an integer in 1..${max}`);
  }
}

function assertNonNegInt(value, name, max) {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${name} must be an integer in 0..${max}`);
  }
}

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be finite`);
  }
}

function assertFinitePositive(value, name, allowZero = false) {
  assertFiniteNumber(value, name);
  if (allowZero ? value < 0 : value <= 0) {
    throw new RangeError(`${name} must be ${allowZero ? 'nonnegative' : 'positive'}`);
  }
  const packed = Math.fround(value);
  if (!Number.isFinite(packed) || (value > 0 && packed <= 0)) {
    throw new RangeError(`${name} is outside float32 range`);
  }
}

function assertLocalVec3(x, y, z, name) {
  assertFiniteNumber(x, `${name}.x`);
  assertFiniteNumber(y, `${name}.y`);
  assertFiniteNumber(z, `${name}.z`);
  if (Math.abs(x) > MAX_LOCAL_ABS || Math.abs(y) > MAX_LOCAL_ABS || Math.abs(z) > MAX_LOCAL_ABS) {
    throw new RangeError(`${name} world-scale positions rejected as local without rebasing`);
  }
}

function assertValidQuat(x, y, z, w, name) {
  assertFiniteNumber(x, `${name}.x`);
  assertFiniteNumber(y, `${name}.y`);
  assertFiniteNumber(z, `${name}.z`);
  assertFiniteNumber(w, `${name}.w`);
  const px = Math.fround(x);
  const py = Math.fround(y);
  const pz = Math.fround(z);
  const pw = Math.fround(w);
  if (![px, py, pz, pw].every(Number.isFinite)) {
    throw new RangeError(`${name} is outside float32 range`);
  }
  if (!(px * px + py * py + pz * pz + pw * pw > 0)) {
    throw new RangeError(`${name} must be a nonzero quaternion`);
  }
}

function workgroupsFor(lanes) {
  return Math.max(0, Math.ceil(lanes / WORKGROUP));
}

function bindingBytes(count) {
  return Math.max(count * VEC4_BYTES, VEC4_BYTES);
}

function bindingU32(count) {
  return Math.max(count * U32_BYTES, U32_BYTES);
}

function destroyQuiet(resource) {
  try {
    resource?.destroy?.();
  } catch {
    // Best-effort cleanup during partial failure.
  }
}

function validateUploadVec4(data, count, { checkLocal = false, label }) {
  if (!(data instanceof Float32Array)) {
    throw new TypeError(`${label} must be Float32Array vec4`);
  }
  const need = count * 4;
  if (data.length < need) {
    throw new RangeError(`partial ${label} payload rejected`);
  }
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const x = data[o];
    const y = data[o + 1];
    const z = data[o + 2];
    const w = data[o + 3];
    if (![x, y, z, w].every(Number.isFinite)) {
      throw new RangeError(`${label} coordinates must be finite`);
    }
    if (checkLocal
      && (Math.abs(x) > MAX_LOCAL_ABS || Math.abs(y) > MAX_LOCAL_ABS || Math.abs(z) > MAX_LOCAL_ABS)) {
      throw new RangeError('world-scale positions rejected as local without rebasing');
    }
  }
}

function validateVesselState(vesselState) {
  if (!(vesselState instanceof Float32Array)) {
    throw new TypeError('vesselState must be Float32Array length 12');
  }
  if (vesselState.length !== VESSEL_FLOATS) {
    throw new RangeError('vesselState must be Float32Array length 12');
  }
  assertLocalVec3(vesselState[0], vesselState[1], vesselState[2], 'vesselState.position');
  assertFiniteNumber(vesselState[3], 'vesselState.position.w');
  assertValidQuat(
    vesselState[4],
    vesselState[5],
    vesselState[6],
    vesselState[7],
    'vesselState.quaternion',
  );
  if (Math.abs(Math.hypot(...vesselState.slice(4, 8)) - 1) > 1e-5) throw new RangeError('vesselState quaternion must be normalized');
  assertFiniteNumber(vesselState[8], 'vesselState.clockHi');
  assertFiniteNumber(vesselState[9], 'vesselState.clockLo');
  if (!(vesselState[8] + vesselState[9] >= 0)) {
    throw new RangeError('vesselState clock hi/lo sum must be nonnegative');
  }
  assertFiniteNumber(vesselState[10], 'vesselState.reserved.z');
  assertFiniteNumber(vesselState[11], 'vesselState.reserved.w');
}

function validatePackedParameters(parameters) {
  if (!(parameters instanceof Float32Array)) {
    throw new TypeError('parameters must be Float32Array length 28');
  }
  if (parameters.length !== PARAMS_FLOATS) {
    throw new RangeError('parameters must be Float32Array length 28');
  }
  for (let i = 0; i < PARAMS_FLOATS; i++) {
    assertFiniteNumber(parameters[i], `parameters[${i}]`);
  }
  validateLiquidFloorPacket(parameters);

  const dt = parameters[3];
  assertFiniteNumber(dt, 'dt');
  if (dt < 0 || dt > 1) {
    throw new RangeError('dt must be in 0..1');
  }
  const packedDt = Math.fround(dt);
  if (!Number.isFinite(packedDt) || (dt > 0 && packedDt <= 0)) {
    throw new RangeError('dt is outside float32 range');
  }

  const inner = parameters[4];
  const outer = parameters[5];
  const height = parameters[6];
  const bottom = parameters[7];
  const radius = parameters[8];
  const tolerance = parameters[9];
  const angularPath = parameters[10];

  assertFinitePositive(inner, 'inner');
  assertFinitePositive(outer, 'outer');
  if (!(outer > inner)) {
    throw new RangeError('outer must be greater than inner');
  }
  assertFinitePositive(height, 'height');
  assertFinitePositive(bottom, 'bottom');
  if (!(height > bottom)) throw new RangeError('bottom must leave a cavity');
  assertFinitePositive(radius, 'radius');
  assertFinitePositive(tolerance, 'tolerance');
  if (!(radius > tolerance)) throw new RangeError('tolerance must be smaller than radius');
  assertFinitePositive(angularPath, 'angularPath', true);
  if (angularPath > MAX_ANGULAR_PATH) {
    throw new RangeError('angularPath must be in 0..pi/2');
  }

  assertLocalVec3(parameters[12], parameters[13], parameters[14], 'previousPosition');
  assertFiniteNumber(parameters[15], 'previousPosition.w');
  assertValidQuat(parameters[16], parameters[17], parameters[18], parameters[19], 'previousQuaternion');
  assertLocalVec3(parameters[20], parameters[21], parameters[22], 'position');
  assertFiniteNumber(parameters[23], 'position.w');
  assertValidQuat(parameters[24], parameters[25], parameters[26], parameters[27], 'quaternion');
  for (const offset of [16, 24]) {
    if (Math.abs(Math.hypot(...parameters.slice(offset, offset + 4)) - 1) > 1e-5) throw new RangeError('motion endpoint quaternions must be normalized');
  }
  if (dt === 0) {
    const a = Array.from(parameters.slice(16, 20));
    const b = Array.from(parameters.slice(24, 28));
    const an = Math.hypot(...a);
    const bn = Math.hypot(...b);
    const sign = a.reduce((sum, v, k) => sum + v * b[k], 0) < 0 ? -1 : 1;
    if (angularPath !== 0 || [0, 1, 2].some((k) => parameters[12 + k] !== parameters[20 + k])
      || a.some((v, k) => v / an !== sign * b[k] / bn)) {
      throw new RangeError('paused step cannot move the vessel');
    }
  }
}

/** Opt-in floor-contact evidence flags packed into motion limits.z. */
export const FLOOR_CONTACT_EVIDENCE_ENABLE = 1;
export const FLOOR_CONTACT_EVIDENCE_CLEAR = 2;

/** Opt-in floor-film deposit / solver retirement. */
export const FLOOR_FILM_DEPOSIT_ENABLE = 1;
/** Upload-epoch status wipe only; mid-epoch encode must not set this bit. */
export const FLOOR_FILM_DEPOSIT_CLEAR = 2;
/** GPU gameplay retention: same-step contact + settled velocity + grounded Y. */
export const FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION = 4;
/** Require depositRequestBits[i]!=0 (explicit bits or host veto under gameplay). */
export const FLOOR_FILM_DEPOSIT_REQUEST_GATE = 8;
export const FLOOR_FILM_DEPOSIT_PARAMS_BYTES = 32;
export const FLOOR_FILM_DEPOSIT_STATUS_BYTES = 16;
export const FLOOR_FILM_DEPOSIT_STATUS_FAIL = 0;
export const FLOOR_FILM_DEPOSIT_STATUS_COUNT = 1;
export const FLOOR_FILM_DEPOSIT_STATUS_CAPACITY = 2;
export const FLOOR_FILM_DEPOSIT_STATUS_RESERVED = 3;
export const FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3 = 1e-18;
export const FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3 = 0.5;
/**
 * Bounded settle speed for gameplay film retention (m/s).
 * Below one glass fixed-step free-fall increment (~g/120 ≈ 0.082 m/s) and above
 * residual contact-projection noise; not a synthetic unitless score.
 */
export const FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS = Math.fround(0.05);
export const FLOOR_FILM_SETTLE_SPEED_MAX_MPS = 64;
export const FLOOR_FILM_GAMEPLAY_RETENTION_KIND = 'glass-floor-film-gameplay-settle';
export const FLOOR_FILM_DEPOSIT_ENTRIES = Object.freeze([
  'clearFloorFilmDeposit',
  'stageFloorFilmDeposit',
]);
/** Opt-in QA: accepted deposits → thickness packet on the owned private batch. */
export const FLOOR_FILM_DEPOSIT_FIELD_ENTRIES = Object.freeze([
  'clearFloorFilmDepositField',
  'buildFloorFilmDepositField',
  'publishFloorFilmDepositField',
]);
export {
  FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_ENABLE,
  FLOOR_FILM_PACKET_BYTES,
};
/** One-use same-batch receipt minted by the latest committed deposit step encode. */
export const FLOOR_FILM_SAME_STEP_RECEIPT_KIND = 'liquid-floor-film-same-step';
/** Opaque handle kind for owner-private step+deposit command batches. */
export const FLOOR_FILM_BATCH_HANDLE_KIND = 'liquid-floor-film-owned-batch';
/** One-use same-batch receipt: deposit staging completed before field publish. */
export const FLOOR_FILM_DEPOSIT_FIELD_RECEIPT_KIND = 'liquid-floor-film-deposit-field';
/** Aggregate / density / motion fail words in the 528B step status buffer (u32 indices). */
export const FLOOR_FILM_STEP_STATUS_FAIL = 0;
export const FLOOR_FILM_STEP_STATUS_DENSITY_FAIL = 64; // STATUS_DENSITY_OFFSET / 4
export const FLOOR_FILM_STEP_STATUS_MOTION_FAIL = 128; // STATUS_MOTION_OFFSET / 4

/**
 * Authoritative accepted film volume for one upload epoch.
 * Proven sum = acceptedCount * immutable authored per-slot volume (not float bitcast).
 */
export function floorFilmAcceptedVolumeM3(acceptedCount, particleVolumeM3) {
  assertNonNegInt(acceptedCount, 'acceptedCount', MAX_CAPACITY);
  const volume = assertAuthoredParticleVolumeM3(particleVolumeM3);
  return acceptedCount * volume;
}

/**
 * Map explicit retention dispositions → deposit requestBits.
 * Only `retain` sets a bit; bounce/in-flight/absent stay 0. Never invents indices.
 * GPU deposit still ANDs these with same-step floorContactBits and status fail=0.
 */
export function packFloorFilmDepositRequestBitsFromRetention(retentionPolicy, count) {
  assertNonNegInt(count, 'count', MAX_CAPACITY);
  const bits = new Uint32Array(Math.max(count, 1));
  if (retentionPolicy == null) return bits;
  if (typeof retentionPolicy !== 'object' || Array.isArray(retentionPolicy)) {
    throw new TypeError('retentionPolicy must be an object');
  }
  const decisions = retentionPolicy.decisions;
  if (decisions == null) return bits;
  if (!Array.isArray(decisions) && typeof decisions[Symbol.iterator] !== 'function') {
    throw new TypeError('retentionPolicy.decisions must be iterable');
  }
  const seen = new Set();
  for (const row of decisions) {
    if (row == null || typeof row !== 'object' || Array.isArray(row)) {
      throw new TypeError('invalid retention decision');
    }
    const index = row.particleIndex;
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new RangeError('retention particleIndex out of bounds');
    }
    if (seen.has(index)) throw new RangeError('duplicate retention particleIndex');
    seen.add(index);
    const disposition = row.disposition;
    if (disposition === 'retain') bits[index] = 1;
    else if (disposition !== 'bounce' && disposition !== 'in-flight') {
      throw new TypeError('invalid retention disposition');
    }
  }
  return bits;
}

function assertSettleSpeedThresholdMps(value, label = 'settleSpeedThresholdMps') {
  assertFiniteNumber(value, label);
  const packed = Math.fround(value);
  if (!(packed >= 0) || packed > FLOOR_FILM_SETTLE_SPEED_MAX_MPS) {
    throw new RangeError(
      `${label} must be in 0..${FLOOR_FILM_SETTLE_SPEED_MAX_MPS} m/s`,
    );
  }
  return packed;
}

function assertGroundedMaxLocalY(value, label = 'groundedMaxLocalY') {
  assertFiniteNumber(value, label);
  const packed = Math.fround(value);
  if (!(Math.abs(packed) <= MAX_LOCAL_ABS)) {
    throw new RangeError(`${label} exceeds local solver bound`);
  }
  return packed;
}

/**
 * Classify one committed local particle for gameplay film retention.
 * Uses same-step floor contact, committed solver velocity (full vector, so
 * vertical rebound counts), and grounded local Y — never synthesizes points.
 */
export function classifyFloorFilmGameplayRetention(sample, policy) {
  if (sample == null || typeof sample !== 'object' || Array.isArray(sample)) {
    throw new TypeError('retention sample required');
  }
  if (policy == null || typeof policy !== 'object' || Array.isArray(policy)) {
    throw new TypeError('gameplay retention policy required');
  }
  const settle = assertSettleSpeedThresholdMps(
    policy.settleSpeedThresholdMps ?? FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS,
  );
  const groundedMaxY = assertGroundedMaxLocalY(policy.groundedMaxLocalY);
  assertFiniteNumber(policy.floorY, 'floorY');
  const floorY = Math.fround(policy.floorY);
  const volume = assertAuthoredParticleVolumeM3(
    policy.particleVolumeM3 ?? sample.particleVolumeM3,
  );
  const contacted = sample.floorContact === true
    || sample.floorContact === 1
    || sample.floorContactBit === 1
    || sample.floorContactBit === true;
  if (!contacted) {
    return Object.freeze({
      disposition: 'in-flight',
      reason: 'no-same-step-floor-contact',
      settleSpeedThresholdMps: settle,
      particleVolumeM3: volume,
      floorY: Math.fround(floorY),
    });
  }
  const vx = sample.vx ?? sample.velocity?.x;
  const vy = sample.vy ?? sample.velocity?.y;
  const vz = sample.vz ?? sample.velocity?.z;
  assertFiniteNumber(vx, 'vx');
  assertFiniteNumber(vy, 'vy');
  assertFiniteNumber(vz, 'vz');
  const speed = Math.hypot(vx, vy, vz);
  if (speed > settle) {
    return Object.freeze({
      disposition: 'bounce',
      reason: 'committed-speed-above-settle-threshold',
      speedMps: speed,
      settleSpeedThresholdMps: settle,
      particleVolumeM3: volume,
      floorY: Math.fround(floorY),
    });
  }
  const y = sample.y ?? sample.position?.y;
  assertFiniteNumber(y, 'y');
  if (Math.fround(y) > groundedMaxY) {
    return Object.freeze({
      disposition: 'bounce',
      reason: 'not-grounded-local-y',
      y: Math.fround(y),
      groundedMaxLocalY: groundedMaxY,
      settleSpeedThresholdMps: settle,
      particleVolumeM3: volume,
      floorY: Math.fround(floorY),
    });
  }
  return Object.freeze({
    disposition: 'retain',
    reason: 'same-step-contact-settled-grounded',
    speedMps: speed,
    settleSpeedThresholdMps: settle,
    particleVolumeM3: volume,
    floorY: Math.fround(floorY),
    groundedMaxLocalY: groundedMaxY,
  });
}

/**
 * Real gameplay retention producer: builds an explicit policy (+ optional CPU
 * decisions when committed local samples are supplied). Does not invent
 * synthetic points, does not mark every slot retained, and does not read GPU.
 */
export function produceFloorFilmGameplayRetention(input = {}) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('gameplay retention input required');
  }
  const settle = assertSettleSpeedThresholdMps(
    input.settleSpeedThresholdMps ?? FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS,
  );
  assertFiniteNumber(input.floorY, 'floorY');
  const floorY = Math.fround(input.floorY);
  let groundedClearanceM = null;
  if (input.groundedClearanceM != null) {
    assertFiniteNumber(input.groundedClearanceM, 'groundedClearanceM');
    groundedClearanceM = Math.fround(input.groundedClearanceM);
  }
  const groundedMaxLocalY = input.groundedMaxLocalY == null
    ? assertGroundedMaxLocalY(
      floorY + (groundedClearanceM == null ? 0.02 : groundedClearanceM),
    )
    : assertGroundedMaxLocalY(input.groundedMaxLocalY);
  const particleVolumeM3 = assertAuthoredParticleVolumeM3(input.particleVolumeM3);
  const policy = Object.freeze({
    kind: FLOOR_FILM_GAMEPLAY_RETENTION_KIND,
    settleSpeedThresholdMps: settle,
    settleSpeedUnits: 'm/s',
    groundedMaxLocalY,
    groundedClearanceM,
    groundedUnits: 'm',
    floorY,
    particleVolumeM3,
    volumeUnits: 'm^3',
    coordinateSpace: 'solver-local',
    noHostReadback: true,
    requiresSameStepFloorContact: true,
    includesVerticalReboundInSpeed: true,
    note: 'GPU deposit evaluates contact+speed+grounded; bounce/in-flight stay live',
  });
  const samples = input.samples;
  if (samples == null) {
    return Object.freeze({ policy, decisions: Object.freeze([]) });
  }
  if (!Array.isArray(samples) && typeof samples[Symbol.iterator] !== 'function') {
    throw new TypeError('samples must be iterable');
  }
  const decisions = [];
  let index = 0;
  for (const sample of samples) {
    if (sample == null || typeof sample !== 'object' || Array.isArray(sample)) {
      throw new TypeError('invalid retention sample');
    }
    const particleIndex = sample.particleIndex == null ? index : sample.particleIndex;
    if (!Number.isInteger(particleIndex) || particleIndex < 0) {
      throw new RangeError('particleIndex out of bounds');
    }
    const classified = classifyFloorFilmGameplayRetention(sample, policy);
    decisions.push(Object.freeze({
      particleIndex,
      disposition: classified.disposition,
      reason: classified.reason,
      particleVolumeM3,
    }));
    index += 1;
  }
  const retainedCount = decisions.filter((row) => row.disposition === 'retain').length;
  return Object.freeze({
    policy,
    decisions: Object.freeze(decisions),
    retainedCount,
    rejectedCount: decisions.length - retainedCount,
  });
}

/** Valid empty thickness packet so optic authenticate treats cellCount=0 as miss, not invalid. */
export function packEmptyFloorFilmThicknessPacket(identity = {}) {
  const cellSizeM = identity.cellSizeM;
  const floorY = identity.floorY == null ? 0 : identity.floorY;
  const maxCells = identity.maxCells == null ? 1 : identity.maxCells;
  if (!Number.isFinite(cellSizeM) || !(cellSizeM > 0) || Math.fround(cellSizeM) !== cellSizeM) {
    throw new RangeError('empty floor-film packet cellSizeM invalid');
  }
  return packFloorFilmThicknessPacket(
    Object.freeze({
      cells: Object.freeze([]),
      cellCount: 0,
      cellSizeM: Math.fround(cellSizeM),
      floorY: Math.fround(floorY),
      maxCells,
      admittedVolumeM3: 0,
      areaM2: Math.fround(cellSizeM * cellSizeM),
    }),
    {
      revision: identity.revision == null ? 1 : identity.revision,
      sceneId: identity.sceneId == null ? 'glass-liquid' : identity.sceneId,
      pose: identity.pose == null
        ? Object.freeze({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 })
        : identity.pose,
    },
  );
}

/** Assembled instrumentation blocks only; insert markers remain for re-assembly. */
const FLOOR_CONTACT_EVIDENCE_BLOCK = /\/\*FLOOR_CONTACT_EVIDENCE\*\/[\s\S]*?\/\*FLOOR_CONTACT_EVIDENCE_END\*\//g;
const FLOOR_FILM_DEPOSIT_BLOCK = /\/\*FLOOR_FILM_DEPOSIT\*\/[\s\S]*?\/\*FLOOR_FILM_DEPOSIT_END\*\//g;

/** Canonical raw motion markers (no binding 8). Opt-in assembly injects snippets here. */
const FLOOR_CONTACT_EVIDENCE_INSERTS = Object.freeze([
  Object.freeze({
    marker: '/*FLOOR_CONTACT_EVIDENCE_BINDING*/',
    snippet: '@group(0) @binding(8) var<storage, read_write> floorContactBits: array<u32>;',
  }),
  Object.freeze({
    marker: '/*FLOOR_CONTACT_EVIDENCE_HELPERS*/',
    snippet: `fn motionFloorEvidenceEnabled() -> bool {
  return (motionParameters.limits.z & 1u) != 0u;
}
fn motionFloorEvidenceClear() -> bool {
  return (motionParameters.limits.z & 2u) != 0u;
}`,
  }),
  Object.freeze({
    marker: '/*FLOOR_CONTACT_EVIDENCE_CAPACITY*/',
    snippet: `if (motionFloorEvidenceEnabled()) {
    ok = ok && arrayLength(&floorContactBits) >= n;
  }`,
  }),
  Object.freeze({
    marker: '/*FLOOR_CONTACT_EVIDENCE_CLEAR*/',
    snippet: `let i = id.x;
  if (motionFloorEvidenceEnabled() && motionFloorEvidenceClear()
    && motionCapacities() && i < motionParameters.limits.x) {
    floorContactBits[i] = 0u;
  }`,
  }),
  Object.freeze({
    marker: '/*FLOOR_CONTACT_EVIDENCE_PREDICT*/',
    snippet: `// OR true successful floor apply across initial + static CCD predicts.
  if (motionFloorEvidenceEnabled() && result.floorContact != 0u) {
    floorContactBits[i] = 1u;
  }`,
  }),
  Object.freeze({
    marker: '/*FLOOR_CONTACT_EVIDENCE_COMMIT*/',
    snippet: `// Motion rollback: clear any candidate floor bits for this particle.
    if (motionFloorEvidenceEnabled() && i < arrayLength(&floorContactBits)) {
      floorContactBits[i] = 0u;
    }`,
  }),
]);

/** Remove assembled evidence blocks; insert markers stay (default / probe ABI). */
export function stripFloorContactEvidence(source) {
  return String(source).replace(FLOOR_CONTACT_EVIDENCE_BLOCK, '');
}

/**
 * Explicit opt-in: inject floor-contact storage binding 8 + write sites into
 * canonical raw motion WGSL. Does not duplicate contact/motion solver logic.
 */
export function assembleFloorContactEvidence(source) {
  let out = stripFloorContactEvidence(source);
  for (const { marker, snippet } of FLOOR_CONTACT_EVIDENCE_INSERTS) {
    if (!out.includes(marker)) {
      throw new Error(`floor-contact evidence marker missing: ${marker}`);
    }
    out = out.replace(
      marker,
      `${marker}\n/*FLOOR_CONTACT_EVIDENCE*/\n${snippet}\n/*FLOOR_CONTACT_EVIDENCE_END*/`,
    );
  }
  return out;
}

/** Motion markers: skip predict for solver-retired slots (position.w == 0). */
const FLOOR_FILM_DEPOSIT_MOTION_INSERTS = Object.freeze([
  Object.freeze({
    marker: '/*FLOOR_FILM_DEPOSIT_PREDICT_SKIP*/',
    snippet: `// Retired deposit slots stay kinematic; density/motion exclude them.
  if (motionPositions[i].w == 0.0) {
    motionCandidates[i] = motionPositions[i];
    velocityCandidates[i] = motionVelocities[i];
    return;
  }`,
  }),
]);

/** Density markers: exclude retired slots from hashing / PBF. */
const FLOOR_FILM_DEPOSIT_DENSITY_INSERTS = Object.freeze([
  Object.freeze({
    marker: '/*FLOOR_FILM_DEPOSIT_BUILD_SKIP*/',
    snippet: `if (positions[i].w == 0.0) {
    next[i] = SENTINEL;
    return;
  }`,
  }),
  Object.freeze({
    marker: '/*FLOOR_FILM_DEPOSIT_LAMBDA_SKIP*/',
    snippet: `if (positions[i].w == 0.0) {
    constraints[i] = vec4f(params.restDensity, 0.0, 0.0, 0.0);
    return;
  }`,
  }),
  Object.freeze({
    marker: '/*FLOOR_FILM_DEPOSIT_PROJECT_SKIP*/',
    snippet: `if (positions[i].w == 0.0) {
    corrected[i] = positions[i];
    return;
  }`,
  }),
]);

export function stripFloorFilmDepositInactive(source) {
  return String(source).replace(FLOOR_FILM_DEPOSIT_BLOCK, '');
}

function assembleDepositMarkers(source, inserts, label) {
  let out = stripFloorFilmDepositInactive(source);
  for (const { marker, snippet } of inserts) {
    if (!out.includes(marker)) {
      throw new Error(`${label} marker missing: ${marker}`);
    }
    out = out.replace(
      marker,
      `${marker}\n/*FLOOR_FILM_DEPOSIT*/\n${snippet}\n/*FLOOR_FILM_DEPOSIT_END*/`,
    );
  }
  return out;
}

/** Opt-in: assemble motion skips for deposit-retired slots. Raw ABI unchanged. */
export function assembleFloorFilmDepositMotion(source) {
  return assembleDepositMarkers(source, FLOOR_FILM_DEPOSIT_MOTION_INSERTS, 'floor-film deposit motion');
}

/** Opt-in: assemble density skips for deposit-retired slots. */
export function assembleFloorFilmDepositDensity(source) {
  return assembleDepositMarkers(source, FLOOR_FILM_DEPOSIT_DENSITY_INSERTS, 'floor-film deposit density');
}

function assertAuthoredParticleVolumeM3(volumeM3) {
  assertFinitePositive(volumeM3, 'particleVolumeM3');
  const packed = Math.fround(volumeM3);
  if (!(packed >= FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3) || !(packed <= FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3)) {
    throw new RangeError(
      `particleVolumeM3 must be in ${FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3}..${FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3}`,
    );
  }
  return packed;
}

function writeDepositParamsBytes(view, {
  count, maxDeposits, revision, flags, particleVolumeM3, floorY = 0,
  settleSpeedThresholdMps = 0, groundedMaxLocalY = 0,
}) {
  const u32 = new Uint32Array(view.buffer, view.byteOffset, 8);
  const f32 = new Float32Array(view.buffer, view.byteOffset, 8);
  u32[0] = count >>> 0;
  u32[1] = maxDeposits >>> 0;
  u32[2] = revision >>> 0;
  u32[3] = flags >>> 0;
  f32[4] = particleVolumeM3;
  f32[5] = floorY;
  f32[6] = settleSpeedThresholdMps;
  f32[7] = groundedMaxLocalY;
}

function writeMotionParamsBytes(view, parameters, count, maxWork, evidenceFlags = 0) {
  const f32 = new Float32Array(view.buffer, view.byteOffset, PARAMS_FLOATS);
  f32.set(parameters);
  const u32 = new Uint32Array(view.buffer, view.byteOffset, 32);
  u32[28] = count >>> 0;
  u32[29] = maxWork >>> 0;
  u32[30] = evidenceFlags >>> 0;
  u32[31] = 0;
}

function buildStaticParameters(parameters) {
  const staticParams = Float32Array.from(parameters);
  staticParams[0] = 0;
  staticParams[1] = 0;
  staticParams[2] = 0;
  staticParams[3] = 1;
  staticParams[10] = 0;
  for (let i = 0; i < 8; i++) {
    staticParams[12 + i] = staticParams[20 + i];
  }
  return staticParams;
}

function writeDensityParamsBytes(view, count, bucketCount, maxVisits, h, mass, restDensity, epsilon, pressureStrength) {
  const u32 = new Uint32Array(view.buffer, view.byteOffset, 8);
  const f32 = new Float32Array(view.buffer, view.byteOffset, 8);
  u32[0] = count >>> 0;
  u32[1] = bucketCount >>> 0;
  u32[2] = maxVisits >>> 0;
  f32[3] = pressureStrength;
  f32[4] = h;
  f32[5] = mass;
  f32[6] = restDensity;
  f32[7] = epsilon;
}

function createMappedBuffer(device, bufferUsage, label, size, fill) {
  if (typeof device.createBuffer !== 'function') {
    throw new TypeError('device.createBuffer required');
  }
  const mapped = device.createBuffer({
    label,
    size,
    usage: bufferUsage,
    mappedAtCreation: true,
  });
  try {
    fill(new Uint8Array(mapped.getMappedRange()));
    mapped.unmap();
    return mapped;
  } catch (error) {
    destroyQuiet(mapped);
    throw error;
  }
}

function createMappedUniform(device, usage, label, size, fill) {
  return createMappedBuffer(device, usage.UNIFORM, label, size, fill);
}

/** Encoder-owned immutable STORAGE snapshot (not queue.writeBuffer into a shared buffer). */
function createMappedStorage(device, usage, label, size, fill) {
  return createMappedBuffer(device, usage.STORAGE, label, size, fill);
}

function dispatchPass(encoder, pipeline, bindGroup, groups, label) {
  const pass = encoder.beginComputePass({ label });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.dispatchWorkgroups(groups, 1, 1);
  pass.end();
}

class LiquidFluidGpu {
  constructor(state) {
    Object.assign(this, state);
    this._dead = false;
    this._count = 0;
    this._revision = 0;
    this._inflight = [];
    this._tempUniforms = new Set();
    /** @type {null|{token:object,handle:object,uploadEpoch:number,consumed:boolean}} */
    this._floorFilmStepReceipt = null;
    this._floorFilmStepSeq = 0;
    this._floorFilmBatchSeq = 0;
    /** @type {null|{token:object,handle:object,uploadEpoch:number,consumed:boolean}} */
    this._floorFilmDepositFieldReceipt = null;
    /**
     * Owner-private step+deposit encoder batch for the deposit opt-in path.
     * The public handle never exposes the raw encoder/command buffer. Commands
     * against persistent particle/deposit buffers must be finish+queue.submit
     * via submitFloorFilmBatch(handle) or permanently discarded before
     * upload()/reset; otherwise a late external submit could mutate the next
     * epoch's buffers.
     * @type {null|{handle:object,encoder:object|null,uploadEpoch:number,batchSeq:number}}
     */
    this._floorFilmOwnedBatch = null;
    // Device loss is an alternative safe retirement signal, not a fence that
    // every normal disposal must await (it usually never resolves).
    if (this._device.lost?.then) {
      Promise.resolve(this._device.lost).then(() => {
        this._dead = true;
        this._invalidateFloorFilmStepReceipt();
        this._floorFilmOwnedBatch = null;
        this._releaseResources();
      }, () => undefined);
    }
  }

  get capacity() {
    return this._capacity;
  }

  get bucketCount() {
    return this._bucketCount;
  }

  get count() {
    return this._count;
  }

  get revision() {
    return this._revision;
  }

  get status() {
    return this._status;
  }

  get positions() {
    return this._committedPositions;
  }

  get velocities() {
    return this._committedVelocities;
  }

  get vessel() {
    return this._committedVessel;
  }

  /**
   * Opt-in per-particle floor-contact evidence buffer (u32×capacity), or null.
   * Bits are raw successful glassApplyFloorContact latches written during motion.
   * Same-step generation eligibility requires the full motion/density transaction
   * aggregate status fail+unresolved words to be zero after the step — contact ≠ film.
   */
  get floorContactBits() {
    return this._floorContactBits;
  }

  get floorContactEvidence() {
    return this._floorContactEvidence === true;
  }

  /**
   * Opt-in CPU lifecycle descriptor for retained-film slot ownership checks.
   * Evidence-only: volume/removal APIs stay null.
   * Deposit opt-in: authored particleVolumeM3 + GPU slotInactive / staging retirement.
   * Default (evidence off) returns null. No gameplay readback.
   */
  get particleSlotLifecycle() {
    if (!this._floorContactEvidence) return null;
    const deposit = this._floorFilmDeposit === true;
    return Object.freeze({
      owner: 'rhi/liquid-fluid-gpu.mjs::LiquidFluidGpu',
      revision: this._revision,
      count: this._count,
      capacity: this._capacity,
      generation: this._revision,
      slotIdentity: 'dense-index-0..count-1',
      slotStability: 'stable-until-upload-or-dispose',
      floorContactEvidence: true,
      floorContactBitsBinding: 8,
      floorContactBits: this._floorContactBits,
      floorFilmDeposit: deposit,
      authoritativeVolumeApi: deposit
        ? Object.freeze({
          kind: 'authored-particle-volume-m3',
          volumeM3: this._particleVolumeM3,
          epochVolume: 'acceptedCount * particleVolumeM3',
          note: 'explicit create option; not visual radius, density.mass, or float bitcast atomicAdd',
        })
        : null,
      removalApi: deposit
        ? Object.freeze({
          kind: 'gpu-slot-inactive-after-accepted-deposit',
          slotInactive: this._slotInactive,
          depositStaging: this._depositStaging,
          depositStatus: this._depositStatus,
          inactivePositionW: 0,
          persistentAppend: 'upload-epoch',
          note: 'inactive only after volume is in accepted deposit staging; saturating capacity fail leaves live and does not grow accepted count',
        })
        : null,
      volumeNote: deposit
        ? 'authored particleVolumeM3 owns per-slot film volume; epoch sum = acceptedCount * volume'
        : 'density.mass/restDensity are per-step uniforms only',
      removalNote: deposit
        ? 'slotInactive + position.w=0 after durable deposit; particle count unchanged; staging persists until upload'
        : 'count changes only via upload(); no remove/retire/compact',
      invalidation: Object.freeze(deposit
        ? ['upload', 'dispose']
        : ['upload', 'dispose', 'commitMotion-status-fail']),
      rendererIntegration: deposit
        ? Object.freeze({
          inactiveDistinguishable: 'committedPositions.w==0',
          sceneOptIn: 'createGlassLiquidRuntime({ floorFilmScene:true }) + ?glassFloorFilm=1',
          outstanding: 'gameplay settle retention producer wired on floorFilmScene surface path; live GPU/visual puddle gates still open',
          gameplayRetention: this._floorFilmGameplayRetention === true,
        })
        : null,
    });
  }

  get floorFilmDeposit() {
    return this._floorFilmDeposit === true;
  }

  get depositCapacity() {
    return this._floorFilmDeposit ? this._depositCapacity : null;
  }

  get particleVolumeM3() {
    return this._floorFilmDeposit ? this._particleVolumeM3 : null;
  }

  get slotInactive() {
    return this._slotInactive;
  }

  get depositStaging() {
    return this._depositStaging;
  }

  get depositStatus() {
    return this._depositStatus;
  }

  get depositRequestBits() {
    return this._depositRequestBits;
  }

  /** Opt-in QA deposit→thickness packet path (requires floorFilmDeposit). */
  get floorFilmDepositField() {
    return this._floorFilmDepositField === true;
  }

  /** Scene opt-in: deposit+field wired for glass host (default false). */
  get floorFilmScene() {
    return this._floorFilmScene === true;
  }

  /** Scene/default gameplay retention from contact+settle+grounded (no host readback). */
  get floorFilmGameplayRetention() {
    return this._floorFilmGameplayRetention === true;
  }

  get floorFilmSettleSpeedThresholdMps() {
    return this._floorFilmGameplayRetention ? this._floorFilmSettleSpeedThresholdMps : null;
  }

  get floorFilmGroundedMaxLocalY() {
    return this._floorFilmGameplayRetention ? this._floorFilmGroundedMaxLocalY : null;
  }

  /** Immutable gameplay policy descriptor handed to scene frames. */
  get floorFilmGameplayRetentionPolicy() {
    return this._floorFilmGameplayRetentionPolicy;
  }

  get floorFilmPacket() {
    return this._floorFilmPacket;
  }

  get floorFilmPacketCandidate() {
    return this._floorFilmPacketCandidate;
  }

  get floorFilmFieldStatus() {
    return this._floorFilmFieldStatus;
  }

  _assertLive(op) {
    if (this._dead) throw new Error(`liquid fluid GPU ${op} after dispose`);
  }

  _motionEvidenceFlags(clearBits) {
    if (!this._floorContactEvidence) return 0;
    // Initial minting predict: ENABLE|CLEAR. Static same-step iterates: ENABLE
    // only so OR'd contact bits accumulate within the substep, not across steps.
    return FLOOR_CONTACT_EVIDENCE_ENABLE
      | (clearBits ? FLOOR_CONTACT_EVIDENCE_CLEAR : 0);
  }

  _invalidateFloorFilmStepReceipt() {
    this._floorFilmStepReceipt = null;
    this._floorFilmDepositFieldReceipt = null;
  }

  _assertNoFloorFilmOwnedBatch(op) {
    if (this._floorFilmOwnedBatch) {
      throw new Error(
        `submit or discard pending floor-film encoder batch before ${op}`,
      );
    }
  }

  _assertOpaqueFloorFilmBatchHandle(handle) {
    if (!handle || typeof handle !== 'object') {
      throw new TypeError('floor-film batch handle required');
    }
    if (handle.kind !== FLOOR_FILM_BATCH_HANDLE_KIND) {
      throw new TypeError('floor-film batch handle kind mismatch');
    }
    if (Object.prototype.hasOwnProperty.call(handle, 'encoder')
      || Object.prototype.hasOwnProperty.call(handle, 'commandBuffer')
      || Object.prototype.hasOwnProperty.call(handle, 'command')) {
      throw new Error('floor-film batch handle must not expose encoder or command buffer');
    }
  }

  /**
   * Create or reuse the owner-private step+deposit encoder. The returned
   * handle is opaque: callers never receive the raw encoder/command buffer.
   */
  _ensureFloorFilmOwnedBatch() {
    if (!this._floorFilmDeposit) {
      throw new Error('floorFilmDeposit opt-in required');
    }
    const open = this._floorFilmOwnedBatch;
    if (open) {
      if (open.uploadEpoch !== this._revision || !open.encoder) {
        throw new Error('stale floor-film encoder batch');
      }
      return open;
    }
    this._floorFilmBatchSeq += 1;
    const batchSeq = this._floorFilmBatchSeq;
    const handle = Object.freeze({
      kind: FLOOR_FILM_BATCH_HANDLE_KIND,
      batchSeq,
      uploadEpoch: this._revision,
    });
    const encoder = this._device.createCommandEncoder({
      label: 'liquid-floor-film-owned-batch',
    });
    this._floorFilmOwnedBatch = {
      handle,
      encoder,
      uploadEpoch: this._revision,
      batchSeq,
    };
    return this._floorFilmOwnedBatch;
  }

  _matchFloorFilmBatchHandle(handle, op) {
    this._assertOpaqueFloorFilmBatchHandle(handle);
    const open = this._floorFilmOwnedBatch;
    if (!open) {
      throw new Error(`stale or replayed floor-film batch handle (${op})`);
    }
    if (handle !== open.handle) {
      throw new Error(`stale or replayed floor-film batch handle (${op})`);
    }
    if (open.uploadEpoch !== this._revision || handle.uploadEpoch !== this._revision) {
      throw new Error('stale floor-film encoder batch');
    }
    return open;
  }

  /** Permanently drop the private encoder so it cannot be finished/submitted later. */
  _discardFloorFilmOwnedBatchPermanent() {
    const open = this._floorFilmOwnedBatch;
    if (!open) return false;
    open.encoder = null;
    this._floorFilmOwnedBatch = null;
    this._invalidateFloorFilmStepReceipt();
    return true;
  }

  /**
   * Finish the private encoder and queue.submit before releasing the upload/reset
   * guard. On finish/submit failure the private batch is discarded permanently
   * (never unlocks while a finishable encoder remains). Default step()/stepFrame()
   * keep their own internal submit path.
   */
  submitFloorFilmBatch(handle, uniforms = null) {
    this._assertLive('submitFloorFilmBatch');
    if (!this._floorFilmDeposit) {
      throw new Error('floorFilmDeposit opt-in required');
    }
    const batch = this._matchFloorFilmBatchHandle(handle, 'submit');
    if (!batch.encoder) {
      this._discardFloorFilmOwnedBatchPermanent();
      throw new Error('stale or replayed floor-film batch handle (submit)');
    }
    let command;
    try {
      command = batch.encoder.finish();
    } catch (error) {
      this._discardFloorFilmOwnedBatchPermanent();
      throw error;
    }
    // Drop the private encoder reference before queue.submit so a throw cannot
    // leave a finishable encoder after the reset guard is eventually released.
    batch.encoder = null;
    try {
      this._device.queue.submit([command]);
    } catch (error) {
      this._discardFloorFilmOwnedBatchPermanent();
      throw error;
    }
    // Unlock upload/reset only after queue.submit returned.
    this._floorFilmOwnedBatch = null;
    this._invalidateFloorFilmStepReceipt();
    // Retire transient uniforms without bumping upload-epoch revision (deposit
    // staging persists across solver steps until upload()).
    if (uniforms != null) {
      if (!Array.isArray(uniforms) && !(uniforms instanceof Array)) {
        throw new TypeError('submitFloorFilmBatch uniforms must be an array');
      }
      let submitted;
      try { submitted = this._device.queue.onSubmittedWorkDone(); }
      catch (error) { throw error; }
      for (const buffer of uniforms) this._retireUniform(buffer, submitted);
    }
  }

  /**
   * Permanently abandon an unsubmitted private step+deposit batch. Safe no-op
   * when none is pending; stale/replayed handles fail closed when a different
   * batch is open.
   */
  discardFloorFilmBatch(handle) {
    this._assertLive('discardFloorFilmBatch');
    if (!this._floorFilmDeposit) {
      throw new Error('floorFilmDeposit opt-in required');
    }
    if (!this._floorFilmOwnedBatch) return;
    this._matchFloorFilmBatchHandle(handle, 'discard');
    this._discardFloorFilmOwnedBatchPermanent();
  }

  /**
   * Mint a one-use same-batch receipt for the latest deposit-enabled substep.
   * Only pins upload/reset when encoding into the deferred owned batch.
   * Default step()/stepFrame() mint then invalidate after their own submit.
   */
  _mintFloorFilmStepReceipt(encoder) {
    if (!this._floorFilmDeposit) return null;
    const owned = this._floorFilmOwnedBatch;
    const handle = owned && owned.encoder === encoder ? owned.handle : null;
    this._floorFilmStepSeq += 1;
    const token = Object.freeze({
      kind: FLOOR_FILM_SAME_STEP_RECEIPT_KIND,
      stepSeq: this._floorFilmStepSeq,
      uploadEpoch: this._revision,
      contactEvidenceClear: true,
    });
    this._floorFilmStepReceipt = {
      token,
      handle,
      uploadEpoch: this._revision,
      consumed: false,
    };
    return token;
  }

  _assertFloorFilmStepReceipt(stepReceipt) {
    const open = this._floorFilmStepReceipt;
    if (!open || open.consumed) {
      throw new Error('same-step floor-film deposit receipt missing');
    }
    if (stepReceipt == null) {
      throw new Error('same-step floor-film deposit receipt missing');
    }
    if (stepReceipt !== open.token) {
      throw new Error('stale or replayed floor-film step receipt');
    }
    const batch = this._floorFilmOwnedBatch;
    if (!batch || !open.handle || open.handle !== batch.handle) {
      throw new Error('cross-batch floor-film deposit rejected');
    }
    if (open.uploadEpoch !== this._revision || stepReceipt.uploadEpoch !== this._revision) {
      throw new Error('stale floor-film step receipt');
    }
    return open;
  }

  _consumeFloorFilmStepReceipt(stepReceipt) {
    const open = this._assertFloorFilmStepReceipt(stepReceipt);
    open.consumed = true;
    this._floorFilmStepReceipt = null;
    return open.token;
  }

  _track(promise) {
    const tracked = Promise.resolve(promise).then(
      () => undefined,
      () => undefined,
    );
    this._inflight.push(tracked);
    tracked.finally(() => {
      const index = this._inflight.indexOf(tracked);
      if (index >= 0) this._inflight.splice(index, 1);
    });
    return tracked;
  }

  _retireUniform(buffer, afterSubmit) {
    this._tempUniforms.add(buffer);
    const retire = () => {
      if (this._tempUniforms.has(buffer)) {
        this._tempUniforms.delete(buffer);
        destroyQuiet(buffer);
      }
    };
    const done = Promise.resolve(afterSubmit).then(retire, () => undefined);
    this._track(done);
  }

  _observeSubmission(uniforms) {
    // Submission happened: own resources and revision even if fence querying throws.
    for (const buffer of uniforms) this._tempUniforms.add(buffer);
    this._revision += 1;
    let submitted;
    try { submitted = this._device.queue.onSubmittedWorkDone(); }
    catch (error) {
      throw error;
    }
    for (const buffer of uniforms) this._retireUniform(buffer, submitted);
  }

  upload(positions, velocities, vesselState, count) {
    this._assertLive('upload');
    // Reject epoch reset while step+deposit commands still reference live buffers.
    this._assertNoFloorFilmOwnedBatch('upload');
    assertNonNegInt(count, 'count', this._capacity);
    validateUploadVec4(positions, count, { checkLocal: true, label: 'positions' });
    validateUploadVec4(velocities, count, { checkLocal: false, label: 'velocities' });
    validateVesselState(vesselState);

    const bytes = count * VEC4_BYTES;
    if (bytes > 0) {
      this._device.queue.writeBuffer(
        this._committedPositions,
        0,
        positions.buffer,
        positions.byteOffset,
        bytes,
      );
      this._device.queue.writeBuffer(
        this._committedVelocities,
        0,
        velocities.buffer,
        velocities.byteOffset,
        bytes,
      );
    }
    this._device.queue.writeBuffer(
      this._committedVessel,
      0,
      vesselState.buffer,
      vesselState.byteOffset,
      VESSEL_BYTES,
    );
    this._count = count;
    this._revision += 1;
    // Upload ends the epoch and invalidates any open same-step deposit receipt.
    this._invalidateFloorFilmStepReceipt();
    if (this._floorFilmDeposit) {
      // Fresh upload ends the deposit epoch: coherent particle + deposit reset.
      // No mid-epoch clearCounters; staging/count persist across solver steps until here.
      this._device.queue.writeBuffer(
        this._slotInactive,
        0,
        new Uint32Array(Math.max(count, 1)),
      );
      this._device.queue.writeBuffer(
        this._depositStatus,
        0,
        new Uint32Array(4),
      );
      this._device.queue.writeBuffer(
        this._depositRequestBits,
        0,
        new Uint32Array(Math.max(count, 1)),
      );
      this._device.queue.writeBuffer(
        this._depositStaging,
        0,
        new Float32Array(Math.max(this._depositCapacity, 1) * 4),
      );
      if (this._floorContactBits) {
        this._device.queue.writeBuffer(
          this._floorContactBits,
          0,
          new Uint32Array(Math.max(count, 1)),
        );
      }
      if (this._floorFilmDepositField) {
        // Epoch reset: clear CURRENT/fail so a stale packet cannot stay marked current.
        this._device.queue.writeBuffer(
          this._floorFilmFieldStatus,
          0,
          new Uint32Array(FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES / 4),
        );
        this._device.queue.writeBuffer(
          this._floorFilmPacketCandidate,
          0,
          new Uint32Array(FLOOR_FILM_PACKET_BYTES / 4),
        );
        // Seed a valid empty live packet so optic authenticate sees cellCount=0
        // (miss) rather than an all-zero invalid header until the first publish.
        const empty = packEmptyFloorFilmThicknessPacket({
          revision: Math.max(this._revision, 1),
          sceneId: this._floorFilmSceneId,
          cellSizeM: this._floorFilmCellSizeM,
          floorY: this._floorFilmFloorY,
          maxCells: Math.max(this._depositCapacity, 1),
          pose: this._floorFilmPose,
        });
        this._device.queue.writeBuffer(
          this._floorFilmPacket,
          0,
          empty,
        );
      }
    }
    return {
      count: this._count,
      revision: this._revision,
      positions: this._committedPositions,
      velocities: this._committedVelocities,
      vessel: this._committedVessel,
      status: this._status,
      slotInactive: this._slotInactive,
      depositStaging: this._depositStaging,
      depositStatus: this._depositStatus,
      floorFilmPacket: this._floorFilmPacket,
      floorFilmFieldStatus: this._floorFilmFieldStatus,
    };
  }

  /**
   * Encode one committed solver substep into the owner-private batch and mint a
   * one-use same-batch receipt for a following encodeFloorFilmDeposit. Forces
   * contact ENABLE|CLEAR on the initial motion predict. Does not submit.
   * Returns an opaque `batch` handle (no raw encoder/command buffer).
   * Default step()/stepFrame() remain unchanged and invalidate any mint after
   * their own submit.
   */
  encodeCommittedFloorFilmStep(parameters, density, endpoints) {
    this._assertLive('encodeCommittedFloorFilmStep');
    if (!this._floorFilmDeposit) {
      throw new Error('floorFilmDeposit opt-in required');
    }
    const batch = this._ensureFloorFilmOwnedBatch();
    const uniforms = this._encodeSubstep(batch.encoder, parameters, density, endpoints);
    const stepReceipt = this._floorFilmStepReceipt?.token;
    if (!stepReceipt) {
      this._destroyUniformBatch(uniforms);
      throw new Error('same-step floor-film deposit receipt mint failed');
    }
    return Object.freeze({
      uniforms: Object.freeze(uniforms),
      batch: batch.handle,
      stepReceipt,
      contactEvidenceFlags: FLOOR_CONTACT_EVIDENCE_ENABLE | FLOOR_CONTACT_EVIDENCE_CLEAR,
      status: this._status,
      statusBytes: STATUS_BYTES,
      statusFailIndex: FLOOR_FILM_STEP_STATUS_FAIL,
      statusDensityFailIndex: FLOOR_FILM_STEP_STATUS_DENSITY_FAIL,
      statusMotionFailIndex: FLOOR_FILM_STEP_STATUS_MOTION_FAIL,
    });
  }

  /**
   * Encode opt-in deposit/retirement on the owner-private batch. Prefer either:
   * - ordered `parameters`+`density`+`endpoints` (step then deposit), or
   * - one-use `stepReceipt` from encodeCommittedFloorFilmStep on this batch.
   * Fail closed on missing/stale/replayed/cross-batch receipts. Persistent
   * append within the upload epoch; gates on real aggregate+density+motion
   * status words and floor-contact bits; no readback.
   *
   * Request bits are an immutable batch-owned STORAGE snapshot in the returned
   * uniforms batch (same transient lifecycle as params). Never queue.writeBuffer
   * into the shared upload-epoch `_depositRequestBits` here — that would let two
   * encodes before submit share the last payload, and absent input reuse prior data.
   * Absent `requestBits` is explicitly all-zero (fail-closed against reuse).
   * Returns opaque `batch` handle; submitFloorFilmBatch finishes+queue.submits.
   */
  encodeFloorFilmDeposit(options = {}) {
    this._assertLive('encodeFloorFilmDeposit');
    if (!this._floorFilmDeposit) {
      throw new Error('floorFilmDeposit opt-in required');
    }
    if (options.clearCounters === true) {
      throw new Error(
        'mid-epoch clearCounters forbidden; upload() resets the deposit epoch',
      );
    }
    const hasOrderedStep = options.parameters != null
      || options.density != null
      || options.endpoints != null;
    if (hasOrderedStep) {
      if (options.parameters == null || options.density == null || options.endpoints == null) {
        throw new TypeError('ordered step+deposit requires parameters, density, and endpoints');
      }
      if (options.stepReceipt != null) {
        throw new TypeError('stepReceipt and ordered step fields are mutually exclusive');
      }
    }

    const count = this._count;
    const floorY = options.floorY == null
      ? (this._floorFilmFloorY ?? 0)
      : options.floorY;
    assertFiniteNumber(floorY, 'floorY');
    let requestBits = null;
    if (options.requestBits != null) {
      if (!(options.requestBits instanceof Uint32Array)) {
        throw new TypeError('requestBits must be Uint32Array');
      }
      if (options.requestBits.length < count) {
        throw new RangeError('partial requestBits payload rejected');
      }
      requestBits = options.requestBits;
    }
    const gameplayRetention = options.gameplayRetention == null
      ? this._floorFilmGameplayRetention === true
      : options.gameplayRetention === true;
    if (gameplayRetention && !this._floorFilmDeposit) {
      throw new Error('gameplay retention requires floorFilmDeposit');
    }
    // Persistent append: ENABLE only. CLEAR is upload-epoch host reset, not encode.
    // Default path: ENABLE|REQUEST_GATE. Scene gameplay: ENABLE|GAMEPLAY (no gate
    // unless host also supplies requestBits as a veto mask).
    let flags = FLOOR_FILM_DEPOSIT_ENABLE;
    if (gameplayRetention) flags |= FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION;
    if (requestBits != null || !gameplayRetention) flags |= FLOOR_FILM_DEPOSIT_REQUEST_GATE;
    const settleSpeedThresholdMps = gameplayRetention
      ? assertSettleSpeedThresholdMps(
        options.settleSpeedThresholdMps ?? this._floorFilmSettleSpeedThresholdMps,
      )
      : 0;
    const groundedMaxLocalY = gameplayRetention
      ? assertGroundedMaxLocalY(
        options.groundedMaxLocalY ?? this._floorFilmGroundedMaxLocalY,
      )
      : 0;
    const uniforms = [];
    let consumedReceipt = null;
    let batch = null;
    try {
      if (hasOrderedStep) {
        batch = this._ensureFloorFilmOwnedBatch();
        const stepUniforms = this._encodeSubstep(
          batch.encoder,
          options.parameters,
          options.density,
          options.endpoints,
        );
        uniforms.push(...stepUniforms);
        consumedReceipt = this._consumeFloorFilmStepReceipt(
          this._floorFilmStepReceipt?.token,
        );
      } else {
        // Validate receipt against the open owned batch before continuing encode.
        this._assertFloorFilmStepReceipt(options.stepReceipt);
        batch = this._floorFilmOwnedBatch;
        if (!batch?.encoder) {
          throw new Error('no pending floor-film encoder batch for deposit');
        }
        if (options.batch != null && options.batch !== batch.handle) {
          throw new Error('stale or replayed floor-film batch handle');
        }
        consumedReceipt = this._consumeFloorFilmStepReceipt(options.stepReceipt);
      }

      uniforms.push(createMappedUniform(
        this._device,
        this._usage,
        'liquid-floor-film-deposit-params',
        FLOOR_FILM_DEPOSIT_PARAMS_BYTES,
        (view) => writeDepositParamsBytes(view, {
          count,
          maxDeposits: this._depositCapacity,
          revision: Math.max(this._revision, 1),
          flags,
          particleVolumeM3: this._particleVolumeM3,
          floorY,
          settleSpeedThresholdMps,
          groundedMaxLocalY,
        }),
      ));
      const bitBinding = Math.max(count, 1) * U32_BYTES;
      // Distinct immutable per-encode input; absent payload => explicit zeros.
      const requestInput = createMappedStorage(
        this._device,
        this._usage,
        'liquid-floor-film-deposit-request',
        bitBinding,
        (view) => {
          const u32 = new Uint32Array(view.buffer, view.byteOffset, bitBinding / U32_BYTES);
          u32.fill(0);
          if (requestBits != null && count > 0) {
            u32.set(requestBits.subarray(0, count));
          }
        },
      );
      uniforms.push(requestInput);
      const depositUniform = uniforms[uniforms.length - 2];
      const particleBinding = bindingBytes(count);
      const stagingBytes = Math.max(this._depositCapacity, 1) * VEC4_BYTES;
      // Bind the full 528B aggregate status (not a 16B slice): deposit_step_ok
      // reads folded fail at [0] plus density[64]/motion[128] stage words.
      // Binding 8: committed velocities for gameplay settle (still ≤8 storage).
      const group = this._device.createBindGroup({
        label: 'liquid-floor-film-deposit',
        layout: this._depositBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: depositUniform, offset: 0, size: FLOOR_FILM_DEPOSIT_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._committedPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._floorContactBits, offset: 0, size: bitBinding } },
          { binding: 3, resource: { buffer: requestInput, offset: 0, size: bitBinding } },
          { binding: 4, resource: { buffer: this._slotInactive, offset: 0, size: bitBinding } },
          { binding: 5, resource: { buffer: this._depositStaging, offset: 0, size: stagingBytes } },
          { binding: 6, resource: { buffer: this._depositStatus, offset: 0, size: FLOOR_FILM_DEPOSIT_STATUS_BYTES } },
          { binding: 7, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          { binding: 8, resource: { buffer: this._committedVelocities, offset: 0, size: particleBinding } },
        ],
      });
      const groups = workgroupsFor(Math.max(count, 4));
      dispatchPass(batch.encoder, this._depositPipelines[0], group, 1, 'liquid-floor-film-deposit-clear');
      dispatchPass(batch.encoder, this._depositPipelines[1], group, groups, 'liquid-floor-film-deposit-stage');
      // Mint one-use same-batch receipt so field publish can require deposit-before-field order.
      const depositFieldReceipt = this._floorFilmDepositField
        ? this._mintFloorFilmDepositFieldReceipt(batch.handle)
        : null;
      return Object.freeze({
        uniforms: Object.freeze(uniforms),
        batch: batch.handle,
        requestInput,
        stepReceipt: consumedReceipt,
        depositFieldReceipt,
        slotInactive: this._slotInactive,
        depositStaging: this._depositStaging,
        depositStatus: this._depositStatus,
        particleVolumeM3: this._particleVolumeM3,
        depositCapacity: this._depositCapacity,
        flags,
        gameplayRetention,
        settleSpeedThresholdMps: gameplayRetention ? settleSpeedThresholdMps : null,
        groundedMaxLocalY: gameplayRetention ? groundedMaxLocalY : null,
        persistentAppend: true,
        acceptedVolumeNote: 'acceptedCount * particleVolumeM3',
        stepStatusBindingBytes: STATUS_BYTES,
        noHostReadback: true,
      });
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      throw error;
    }
  }

  _mintFloorFilmDepositFieldReceipt(handle) {
    const token = Object.freeze({
      kind: FLOOR_FILM_DEPOSIT_FIELD_RECEIPT_KIND,
      uploadEpoch: this._revision,
      batchSeq: handle.batchSeq,
    });
    this._floorFilmDepositFieldReceipt = {
      token,
      handle,
      uploadEpoch: this._revision,
      consumed: false,
    };
    return token;
  }

  _consumeFloorFilmDepositFieldReceipt(depositFieldReceipt, batch) {
    const open = this._floorFilmDepositFieldReceipt;
    if (!open || open.consumed) {
      throw new Error('same-batch floor-film deposit-field receipt missing');
    }
    if (depositFieldReceipt == null || depositFieldReceipt !== open.token) {
      throw new Error('stale or replayed floor-film deposit-field receipt');
    }
    if (!batch || open.handle !== batch.handle) {
      throw new Error('cross-batch floor-film deposit-field rejected');
    }
    if (open.uploadEpoch !== this._revision || depositFieldReceipt.uploadEpoch !== this._revision) {
      throw new Error('stale floor-film deposit-field receipt');
    }
    open.consumed = true;
    this._floorFilmDepositFieldReceipt = null;
    return open.token;
  }

  /**
   * Opt-in QA: encode accepted deposit staging → thickness packet on the owned
   * private batch. Requires a one-use depositFieldReceipt from encodeFloorFilmDeposit
   * on the same batch (deposit before field). No encoder exposure, no CPU readback.
   * Rejects out-of-domain metrics on the host; GPU fail-closes without marking CURRENT.
   * Always dispatches clear→build→publish; the WGSL dirty gate skips the fresh
   * rebuild on dry/resting frames when accepted count, upload epoch revision,
   * and grid/pose identity match the live CURRENT packet (or updates pose/scene
   * metadata only when cells remain valid). Fresh rebuild stages sample keys,
   * heapsorts, then reduces (O(samples*log(samples))), replacing linear
   * find+insert. Host never claims a skip without GPU execution and never hides
   * cell-capacity overflow.
   */
  encodeFloorFilmDepositField(options = {}) {
    this._assertLive('encodeFloorFilmDepositField');
    if (!this._floorFilmDepositField) {
      throw new Error('floorFilmDepositField opt-in required');
    }
    const batch = this._floorFilmOwnedBatch;
    if (!batch?.encoder) {
      throw new Error('no pending floor-film encoder batch for deposit-field');
    }
    if (options.batch != null && options.batch !== batch.handle) {
      throw new Error('stale or replayed floor-film batch handle');
    }
    const consumedReceipt = this._consumeFloorFilmDepositFieldReceipt(
      options.depositFieldReceipt,
      batch,
    );
    const cellSizeM = options.cellSizeM;
    const maxCells = options.maxCells == null ? this._depositCapacity : options.maxCells;
    const floorY = options.floorY == null ? 0 : options.floorY;
    const sceneId = options.sceneId;
    const pose = options.pose;
    if (sceneId == null) throw new TypeError('sceneId required');
    if (pose == null || typeof pose !== 'object') throw new TypeError('pose required');
    const revision = Math.max(this._revision, 1);
    const uniforms = [];
    try {
      const paramsWords = packFloorFilmDepositFieldParams({
        maxDeposits: this._depositCapacity,
        maxCells,
        revision,
        sceneId,
        cellSizeM,
        floorY,
        particleVolumeM3: this._particleVolumeM3,
        pose,
        flags: FLOOR_FILM_DEPOSIT_FIELD_ENABLE,
      });
      uniforms.push(createMappedUniform(
        this._device,
        this._usage,
        'liquid-floor-film-deposit-field-params',
        FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES,
        (view) => {
          new Uint8Array(view.buffer, view.byteOffset, FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES)
            .set(new Uint8Array(paramsWords.buffer, paramsWords.byteOffset, FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES));
        },
      ));
      const stagingBytes = Math.max(this._depositCapacity, 1) * VEC4_BYTES;
      // Working spans all deposits for key staging + heapsort (not just maxCells).
      const workingBytes = Math.max(this._depositCapacity, 1) * VEC4_BYTES;
      const group = this._device.createBindGroup({
        label: 'liquid-floor-film-deposit-field',
        layout: this._depositFieldBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniforms[0], offset: 0, size: FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._depositStaging, offset: 0, size: stagingBytes } },
          { binding: 2, resource: { buffer: this._depositStatus, offset: 0, size: FLOOR_FILM_DEPOSIT_STATUS_BYTES } },
          { binding: 3, resource: { buffer: this._floorFilmFieldStatus, offset: 0, size: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES } },
          { binding: 4, resource: { buffer: this._floorFilmPacketCandidate, offset: 0, size: FLOOR_FILM_PACKET_BYTES } },
          { binding: 5, resource: { buffer: this._floorFilmPacket, offset: 0, size: FLOOR_FILM_PACKET_BYTES } },
          { binding: 6, resource: { buffer: this._floorFilmFieldWorking, offset: 0, size: workingBytes } },
        ],
      });
      const clearGroups = workgroupsFor(Math.max(
        FLOOR_FILM_PACKET_BYTES / 4,
        Math.max(this._depositCapacity, maxCells, 8),
      ));
      // Dependent pass order: clear → build → publish (CURRENT only after publish).
      // GPU dirty gate inside build may idle-skip; host always encodes the trio.
      dispatchPass(batch.encoder, this._depositFieldPipelines[0], group, clearGroups, 'liquid-floor-film-deposit-field-clear');
      dispatchPass(batch.encoder, this._depositFieldPipelines[1], group, 1, 'liquid-floor-film-deposit-field-build');
      dispatchPass(batch.encoder, this._depositFieldPipelines[2], group, clearGroups, 'liquid-floor-film-deposit-field-publish');
      return Object.freeze({
        uniforms: Object.freeze(uniforms),
        batch: batch.handle,
        depositFieldReceipt: consumedReceipt,
        packet: this._floorFilmPacket,
        packetCandidate: this._floorFilmPacketCandidate,
        fieldStatus: this._floorFilmFieldStatus,
        packetBytes: FLOOR_FILM_PACKET_BYTES,
        statusBytes: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
        revision,
        maxCells,
        cellSizeM: Math.fround(cellSizeM),
        rayAbi: 'packFloorFilmThicknessPacket / liquid-floor-film-ray.wgsl',
        marksCurrentOnlyAfterPublish: true,
        noCpuReadback: true,
        gpuIdleDirtyGate: true,
        worstCaseRebuild: 'O(samples*log(samples))',
        rebuildAlgorithm: 'stage+heapsort+reduce',
      });
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      throw error;
    }
  }

  /**
   * Scene opt-in: one coherent root frame + deposit/field on the owned private
   * batch. Default non-scene deposit still treats absent requestBits as all-zero.
   * floorFilmScene hands off the gameplay settle policy (GPU evaluates contact +
   * committed velocity + grounded Y; no host readback, no fixture all-retain).
   */
  encodeFloorFilmSceneFrame(substeps, density, options = {}) {
    this._assertLive('encodeFloorFilmSceneFrame');
    if (!this._floorFilmDeposit) {
      throw new Error('floorFilmDeposit opt-in required');
    }
    if (!this._rootPipelines) {
      throw new Error('root WGSL source required for encodeFloorFilmSceneFrame');
    }
    this._assertNoFloorFilmOwnedBatch('encodeFloorFilmSceneFrame');
    if (!Array.isArray(substeps) || substeps.length < 1 || substeps.length > MAX_FRAME_SUBSTEPS) {
      throw new RangeError('frame substep count out of range');
    }
    const settings = this._validateDensityParams(density);
    const packets = substeps;
    for (let i = 1; i < packets.length; i++) {
      const a = packets[i - 1];
      const b = packets[i];
      validatePackedParameters(a);
      validatePackedParameters(b);
      if ([0, 1, 2].some((k) => a[20 + k] !== b[12 + k])) {
        throw new RangeError('discontinuous frame vessel position');
      }
      const same = [0, 1, 2, 3].every((k) => a[24 + k] === b[16 + k]);
      const opposite = [0, 1, 2, 3].every((k) => a[24 + k] === -b[16 + k]);
      if (!same && !opposite) throw new RangeError('discontinuous frame vessel orientation');
    }
    for (const packet of packets) validatePackedParameters(packet);

    let requestBits = options.requestBits ?? null;
    if (requestBits == null && options.retentionPolicy != null
      && options.retentionPolicy.kind !== FLOOR_FILM_GAMEPLAY_RETENTION_KIND
      && options.retentionPolicy.decisions != null) {
      requestBits = packFloorFilmDepositRequestBitsFromRetention(
        options.retentionPolicy,
        this._count,
      );
    }
    if (requestBits != null) {
      if (!(requestBits instanceof Uint32Array)) {
        throw new TypeError('requestBits must be Uint32Array');
      }
      if (requestBits.length < this._count) {
        throw new RangeError('partial requestBits payload rejected');
      }
    }

    const gameplayRetention = options.gameplayRetention == null
      ? (this._floorFilmScene === true || this._floorFilmGameplayRetention === true)
      : options.gameplayRetention === true;
    const retentionPolicy = options.retentionPolicy?.kind === FLOOR_FILM_GAMEPLAY_RETENTION_KIND
      ? options.retentionPolicy
      : (gameplayRetention
        ? (this._floorFilmGameplayRetentionPolicy ?? produceFloorFilmGameplayRetention({
          floorY: options.floorY == null ? this._floorFilmFloorY : options.floorY,
          groundedMaxLocalY: options.groundedMaxLocalY ?? this._floorFilmGroundedMaxLocalY,
          settleSpeedThresholdMps: options.settleSpeedThresholdMps
            ?? this._floorFilmSettleSpeedThresholdMps,
          particleVolumeM3: this._particleVolumeM3,
        }).policy)
        : null);

    const count = this._count;
    const bytes = count * VEC4_BYTES;
    const uniforms = [];
    let batch = null;
    try {
      batch = this._ensureFloorFilmOwnedBatch();
      const encoder = batch.encoder;
      const rootUniform = createMappedUniform(this._device, this._usage, 'liquid-root-params', 16,
        (view) => { new Uint32Array(view.buffer, view.byteOffset, 4)[0] = count; });
      uniforms.push(rootUniform);
      if (bytes > 0) {
        encoder.copyBufferToBuffer(this._committedPositions, 0, this._workingPositions, 0, bytes);
        encoder.copyBufferToBuffer(this._committedVelocities, 0, this._workingVelocities, 0, bytes);
      }
      encoder.copyBufferToBuffer(this._committedVessel, 0, this._workingVessel, 0, VESSEL_BYTES);
      for (let i = 0; i < packets.length; i++) {
        uniforms.push(...this._encodeSubstep(encoder, packets[i], settings, {
          inputPositions: this._workingPositions, inputVelocities: this._workingVelocities,
          inputVessel: this._workingVessel, outputPositions: this._workingPositions,
          outputVelocities: this._workingVelocities, outputVessel: this._workingVessel,
          clearStatus: i === 0,
        }));
      }
      const buffers = [rootUniform, this._status, this._workingPositions, this._workingVelocities,
        this._workingVessel, this._committedPositions, this._committedVelocities, this._committedVessel];
      const sizes = [16, STATUS_BYTES, bindingBytes(count), bindingBytes(count), VESSEL_BYTES,
        bindingBytes(count), bindingBytes(count), VESSEL_BYTES];
      const group = this._device.createBindGroup({
        label: 'liquid-root-publication',
        layout: this._rootBindGroupLayout,
        entries: buffers.map((buffer, binding) => ({
          binding, resource: { buffer, offset: 0, size: sizes[binding] },
        })),
      });
      dispatchPass(encoder, this._rootPipelines[0], group, 1, 'liquid-root-validate');
      dispatchPass(encoder, this._rootPipelines[1], group, Math.max(1, workgroupsFor(count)), 'liquid-root-publish');

      const deposit = this.encodeFloorFilmDeposit({
        stepReceipt: this._floorFilmStepReceipt?.token,
        batch: batch.handle,
        requestBits,
        gameplayRetention,
        floorY: options.floorY == null ? this._floorFilmFloorY : options.floorY,
        settleSpeedThresholdMps: retentionPolicy?.settleSpeedThresholdMps
          ?? options.settleSpeedThresholdMps,
        groundedMaxLocalY: retentionPolicy?.groundedMaxLocalY
          ?? options.groundedMaxLocalY,
      });
      uniforms.push(...deposit.uniforms);

      let field = null;
      if (this._floorFilmDepositField) {
        field = this.encodeFloorFilmDepositField({
          depositFieldReceipt: deposit.depositFieldReceipt,
          batch: batch.handle,
          cellSizeM: options.cellSizeM == null ? this._floorFilmCellSizeM : options.cellSizeM,
          maxCells: options.maxCells == null ? this._depositCapacity : options.maxCells,
          floorY: options.floorY == null ? this._floorFilmFloorY : options.floorY,
          sceneId: options.sceneId == null ? this._floorFilmSceneId : options.sceneId,
          pose: options.pose == null ? this._floorFilmPose : options.pose,
        });
        uniforms.push(...field.uniforms);
      }

      return Object.freeze({
        uniforms: Object.freeze(uniforms),
        batch: batch.handle,
        deposit,
        field,
        status: this._status,
        positions: this._committedPositions,
        velocities: this._committedVelocities,
        vessel: this._committedVessel,
        count,
        revision: this._revision,
        floorFilmPacket: this._floorFilmPacket ?? null,
        floorFilmFieldStatus: this._floorFilmFieldStatus ?? null,
        requestBitsAbsentMeansZero: requestBits == null,
        noFixtureDeposits: true,
        gameplayRetention,
        retentionPolicy,
        noHostReadback: true,
      });
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      if (batch?.handle) {
        try { this.discardFloorFilmBatch(batch.handle); } catch { /* preserve original */ }
      }
      throw error;
    }
  }

  _validateDensityParams(density) {
    if (!density || typeof density !== 'object') {
      throw new TypeError('density step params required');
    }
    const {
      h,
      mass,
      restDensity,
      epsilon,
      maxVisits,
      iterations,
      maxWork,
    } = density;
    assertFinitePositive(h, 'h');
    assertFinitePositive(mass, 'mass');
    assertFinitePositive(restDensity, 'restDensity');
    if (this._capillarity && Math.fround(mass) !== Math.fround(this._capillarity.mass)) {
      throw new RangeError('capillary and density particle mass must agree');
    }
    assertFinitePositive(epsilon, 'epsilon', true);
    const pressureStrength = normalizePressureStrength(density.pressureStrength ?? 0, h);
    assertPositiveInt(maxVisits, 'maxVisits', 0xffffffff);
    assertPositiveInt(iterations, 'iterations', 4);
    assertPositiveInt(maxWork, 'maxWork', MAX_CAPACITY);
    return {
      h,
      mass,
      restDensity,
      epsilon,
      maxVisits,
      iterations,
      maxWork,
      pressureStrength,
    };
  }

  _validateEndpoints(endpoints) {
    if (!endpoints || typeof endpoints !== 'object') {
      throw new TypeError('substep endpoints required');
    }
    const required = [
      'inputPositions',
      'inputVelocities',
      'inputVessel',
      'outputPositions',
      'outputVelocities',
      'outputVessel',
    ];
    for (const name of required) {
      if (endpoints[name] == null || typeof endpoints[name] !== 'object') {
        throw new TypeError(`endpoints.${name} buffer required`);
      }
      const buffer = endpoints[name];
      const size = name.endsWith('Vessel') ? VESSEL_BYTES : bindingBytes(this._count);
      const usage = name.startsWith('input') ? this._usage.COPY_SRC : this._usage.STORAGE;
      if (!Number.isFinite(buffer.size) || buffer.size < size || (buffer.usage & usage) !== usage) {
        throw new RangeError(`endpoints.${name} capacity or usage invalid`);
      }
      const allowed = [this._committedPositions, this._committedVelocities, this._committedVessel,
        this._workingPositions, this._workingVelocities, this._workingVessel];
      if (this._persistent.includes(buffer) && !allowed.includes(buffer)) {
        throw new RangeError(`endpoints.${name} aliases substep scratch`);
      }
    }
    for (let i = 0; i < required.length; i++) {
      for (let j = i + 1; j < required.length; j++) {
        // A same-channel in-place step is safe because inputs are frozen first.
        if (endpoints[required[i]] === endpoints[required[j]] && j !== i + 3) {
          throw new RangeError('substep endpoint channels alias');
        }
      }
    }
    return {
      inputPositions: endpoints.inputPositions,
      inputVelocities: endpoints.inputVelocities,
      inputVessel: endpoints.inputVessel,
      outputPositions: endpoints.outputPositions,
      outputVelocities: endpoints.outputVelocities,
      outputVessel: endpoints.outputVessel,
      clearStatus: endpoints.clearStatus !== false,
    };
  }

  _destroyUniformBatch(uniforms) {
    if (!uniforms) return;
    for (const buffer of uniforms) destroyQuiet(buffer);
  }

  /**
   * Encode one combined substep into an existing command encoder.
   * Does not submit, read back, bump revision, or retire uniforms.
   * Returns the caller-owned immutable uniform batch for later retirement.
   * Frozen/trial/candidate scratch remains owner-owned and serially reused.
   */
  _encodeSubstep(encoder, parameters, density, endpoints) {
    this._assertLive('encodeSubstep');
    if (!encoder || typeof encoder !== 'object') {
      throw new TypeError('command encoder required');
    }
    // Deferred deposit encodes open the owner-private batch before calling here.
    // Default step()/stepFrame() supply a local encoder and submit themselves;
    // they must not pin a deferred owned batch.
    validatePackedParameters(parameters);
    const densityParams = this._validateDensityParams(density);
    const resolved = this._validateEndpoints(endpoints);

    const {
      h,
      mass,
      restDensity,
      epsilon,
      maxVisits,
      iterations,
      maxWork,
    } = densityParams;
    const pressureStrength = densityParams.pressureStrength;
    const count = this._count;
    const bucketCount = this._bucketCount;
    const usage = this._usage;
    const device = this._device;
    const particleBytes = Math.max(count, 0) * VEC4_BYTES;
    const particleBinding = bindingBytes(count);
    const nextBinding = bindingU32(count);
    const headsBytes = bucketCount * U32_BYTES;
    const particleGroups = workgroupsFor(count);
    const clearCellGroups = workgroupsFor(Math.max(bucketCount, 4));

    const uniforms = [];
    try {
      const initialEvidence = this._motionEvidenceFlags(true);
      const retainEvidence = this._motionEvidenceFlags(false);
      uniforms.push(createMappedUniform(
        device,
        usage,
        'liquid-fluid-motion-params',
        MOTION_PARAMS_BYTES,
        (view) => writeMotionParamsBytes(view, parameters, count, maxWork, initialEvidence),
      ));
      uniforms.push(createMappedUniform(
        device,
        usage,
        'liquid-fluid-static-params',
        MOTION_PARAMS_BYTES,
        (view) => writeMotionParamsBytes(
          view, buildStaticParameters(parameters), count, maxWork, retainEvidence,
        ),
      ));
      uniforms.push(createMappedUniform(
        device,
        usage,
        'liquid-fluid-density-params',
        DENSITY_PARAMS_BYTES,
        (view) => writeDensityParamsBytes(
          view,
          count,
          bucketCount,
          maxVisits,
          h,
          mass,
          restDensity,
          epsilon,
          pressureStrength,
        ),
      ));

      const [motionUniform, staticUniform, densityUniform] = uniforms;

      if (particleBytes > 0) {
        encoder.copyBufferToBuffer(
          resolved.inputPositions,
          0,
          this._frozenPositions,
          0,
          particleBytes,
        );
        encoder.copyBufferToBuffer(
          resolved.inputVelocities,
          0,
          this._frozenVelocities,
          0,
          particleBytes,
        );
      }
      encoder.copyBufferToBuffer(
        resolved.inputVessel,
        0,
        this._frozenVessel,
        0,
        VESSEL_BYTES,
      );

      const motionEvidenceEntry = this._floorContactBits
        ? [{
          binding: 8,
          resource: {
            buffer: this._floorContactBits,
            offset: 0,
            size: Math.max(count, 1) * U32_BYTES,
          },
        }]
        : [];
      const motionInitial = device.createBindGroup({
        label: 'liquid-fluid-motion-initial',
        layout: this._motionBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: motionUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._frozenPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._capillary?.velocities ?? this._frozenVelocities, offset: 0, size: particleBinding } },
          { binding: 3, resource: { buffer: this._motionCandPositions, offset: 0, size: particleBinding } },
          { binding: 4, resource: { buffer: this._motionCandVelocities, offset: 0, size: particleBinding } },
          {
            binding: 5,
            resource: {
              buffer: this._status,
              offset: STATUS_MOTION_OFFSET,
              size: STATUS_SLICE_BYTES,
            },
          },
          { binding: 6, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 7, resource: { buffer: this._trialVelocities, offset: 0, size: particleBinding } },
          ...motionEvidenceEntry,
        ],
      });

      const motionStatic = device.createBindGroup({
        label: 'liquid-fluid-motion-static',
        layout: this._motionBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: staticUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._trialVelocities, offset: 0, size: particleBinding } },
          { binding: 3, resource: { buffer: this._motionCandPositions, offset: 0, size: particleBinding } },
          { binding: 4, resource: { buffer: this._motionCandVelocities, offset: 0, size: particleBinding } },
          {
            binding: 5,
            resource: {
              buffer: this._status,
              offset: STATUS_MOTION_OFFSET,
              size: STATUS_SLICE_BYTES,
            },
          },
          { binding: 6, resource: { buffer: this._newTrialPositions, offset: 0, size: particleBinding } },
          { binding: 7, resource: { buffer: this._newTrialVelocities, offset: 0, size: particleBinding } },
          ...motionEvidenceEntry,
        ],
      });

      const densityGroup = device.createBindGroup({
        label: 'liquid-fluid-density',
        layout: this._densityBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: densityUniform, offset: 0, size: DENSITY_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._heads, offset: 0, size: headsBytes } },
          { binding: 3, resource: { buffer: this._next, offset: 0, size: nextBinding } },
          { binding: 4, resource: { buffer: this._constraints, offset: 0, size: particleBinding } },
          { binding: 5, resource: { buffer: this._densityCorrected, offset: 0, size: particleBinding } },
          {
            binding: 6,
            resource: {
              buffer: this._status,
              offset: STATUS_DENSITY_OFFSET,
              size: STATUS_SLICE_BYTES,
            },
          },
          { binding: 7, resource: { buffer: this._densityPrivate, offset: 0, size: particleBinding } },
        ],
      });

      const bridgeFrame = device.createBindGroup({
        label: 'liquid-fluid-bridge-frame',
        layout: this._frameBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: motionUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._frozenPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._frozenVelocities, offset: 0, size: particleBinding } },
          { binding: 3, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 4, resource: { buffer: this._trialVelocities, offset: 0, size: particleBinding } },
          { binding: 5, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          { binding: 6, resource: { buffer: resolved.outputPositions, offset: 0, size: particleBinding } },
          { binding: 7, resource: { buffer: resolved.outputVelocities, offset: 0, size: particleBinding } },
        ],
      });

      const bridgePrepare = device.createBindGroup({
        label: 'liquid-fluid-bridge-prepare',
        layout: this._frameBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: motionUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._frozenPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._frozenVelocities, offset: 0, size: particleBinding } },
          { binding: 3, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 4, resource: { buffer: this._trialVelocities, offset: 0, size: particleBinding } },
          { binding: 5, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          { binding: 6, resource: { buffer: this._densityPrivate, offset: 0, size: particleBinding } },
          { binding: 7, resource: { buffer: resolved.outputVelocities, offset: 0, size: particleBinding } },
        ],
      });

      const prepareVessel = device.createBindGroup({
        label: 'liquid-fluid-prepare-vessel',
        layout: this._frameBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: motionUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._frozenVessel, offset: 0, size: VESSEL_BYTES } },
          // b2 was candidateVessel RO but aliases b6 RW; bind frozenVessel RO instead (unused).
          { binding: 2, resource: { buffer: this._frozenVessel, offset: 0, size: VESSEL_BYTES } },
          { binding: 3, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 4, resource: { buffer: this._trialVelocities, offset: 0, size: particleBinding } },
          { binding: 5, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          { binding: 6, resource: { buffer: this._candidateVessel, offset: 0, size: VESSEL_BYTES } },
          { binding: 7, resource: { buffer: resolved.outputVessel, offset: 0, size: VESSEL_BYTES } },
        ],
      });

      const commitVessel = device.createBindGroup({
        label: 'liquid-fluid-commit-vessel',
        layout: this._frameBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: motionUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._frozenVessel, offset: 0, size: VESSEL_BYTES } },
          { binding: 2, resource: { buffer: this._candidateVessel, offset: 0, size: VESSEL_BYTES } },
          { binding: 3, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 4, resource: { buffer: this._trialVelocities, offset: 0, size: particleBinding } },
          { binding: 5, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          { binding: 6, resource: { buffer: resolved.outputVessel, offset: 0, size: VESSEL_BYTES } },
          { binding: 7, resource: { buffer: resolved.outputVelocities, offset: 0, size: particleBinding } },
        ],
      });

      const [
        clearMotion,
        predictLiquid,
        commitMotion,
      ] = this._motionPipelines;
      const densityPipes = this._densityPipelines;
      const [
        clearFrame,
        foldMotion,
        foldDensity,
        prepareCorrection,
        reconstructVelocity,
        commitFrame,
        prepareVesselFrame,
        commitVesselFrame,
        validateVesselCommit,
      ] = this._framePipelines;

      if (resolved.clearStatus) dispatchPass(encoder, clearFrame, bridgeFrame, 1, 'liquid-fluid-clearFrame');
      if (this._capillary) {
        const kick = this._capillary.encode(encoder, {
          ...this._capillarity,
          positions: this._frozenPositions, velocities: this._frozenVelocities,
          frameStatus: this._status, count, dt: parameters[3],
        });
        uniforms.push(...kick.uniforms);
      }
      dispatchPass(encoder, clearMotion, motionInitial, 1, 'liquid-fluid-clearMotion');
      dispatchPass(encoder, predictLiquid, motionInitial, particleGroups, 'liquid-fluid-predictLiquid');
      dispatchPass(encoder, commitMotion, motionInitial, particleGroups, 'liquid-fluid-commitMotion');
      dispatchPass(encoder, foldMotion, bridgeFrame, 1, 'liquid-fluid-foldMotion-initial');

      for (let iteration = 0; iteration < iterations; iteration++) {
        for (let i = 0; i < densityPipes.length; i++) {
          const groups = i === 0 ? clearCellGroups : particleGroups;
          dispatchPass(
            encoder,
            densityPipes[i],
            densityGroup,
            groups,
            `liquid-fluid-density-${DENSITY_ENTRIES[i]}-${iteration}`,
          );
        }
        dispatchPass(encoder, foldDensity, bridgeFrame, 1, `liquid-fluid-foldDensity-${iteration}`);
        dispatchPass(
          encoder,
          prepareCorrection,
          bridgePrepare,
          particleGroups,
          `liquid-fluid-prepareCorrection-${iteration}`,
        );
        dispatchPass(encoder, clearMotion, motionStatic, 1, `liquid-fluid-static-clear-${iteration}`);
        dispatchPass(
          encoder,
          predictLiquid,
          motionStatic,
          particleGroups,
          `liquid-fluid-static-predict-${iteration}`,
        );
        dispatchPass(
          encoder,
          commitMotion,
          motionStatic,
          particleGroups,
          `liquid-fluid-static-commit-${iteration}`,
        );
        dispatchPass(encoder, foldMotion, bridgeFrame, 1, `liquid-fluid-foldMotion-${iteration}`);
        if (particleBytes > 0) {
          encoder.copyBufferToBuffer(
            this._newTrialPositions,
            0,
            this._trialPositions,
            0,
            particleBytes,
          );
        }
      }

      dispatchPass(encoder, reconstructVelocity, bridgeFrame, particleGroups, 'liquid-fluid-reconstruct');
      dispatchPass(encoder, validateVesselCommit, commitVessel, 1, 'liquid-fluid-validateVesselCommit');
      dispatchPass(encoder, prepareVesselFrame, prepareVessel, 1, 'liquid-fluid-prepareVesselFrame');
      dispatchPass(encoder, commitFrame, bridgeFrame, particleGroups, 'liquid-fluid-commitFrame');
      dispatchPass(encoder, commitVesselFrame, commitVessel, 1, 'liquid-fluid-commitVesselFrame');

      // Latest successful substep owns the open same-step deposit receipt.
      this._mintFloorFilmStepReceipt(encoder);
      return uniforms;
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      throw error;
    }
  }

  step(parameters, density) {
    this._assertLive('step');
    this._assertNoFloorFilmOwnedBatch('step');
    validatePackedParameters(parameters);
    this._validateDensityParams(density);

    const count = this._count;
    const device = this._device;
    const queue = device.queue;
    const publicEndpoints = {
      inputPositions: this._committedPositions,
      inputVelocities: this._committedVelocities,
      inputVessel: this._committedVessel,
      outputPositions: this._committedPositions,
      outputVelocities: this._committedVelocities,
      outputVessel: this._committedVessel,
    };

    let uniforms = null;
    let encoder = null;
    try {
      encoder = device.createCommandEncoder({ label: 'liquid-fluid-step' });
      uniforms = this._encodeSubstep(encoder, parameters, density, publicEndpoints);
      const command = encoder.finish();
      queue.submit([command]);
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      this._invalidateFloorFilmStepReceipt();
      throw error;
    }

    // Default submit path does not pair deposit on this encoder; fail closed.
    this._invalidateFloorFilmStepReceipt();
    this._observeSubmission(uniforms);

    return {
      status: this._status,
      positions: this._committedPositions,
      velocities: this._committedVelocities,
      vessel: this._committedVessel,
      count,
      revision: this._revision,
    };
  }

  /** A bounded list of substeps is one transaction, not adaptive retry logic. */
  stepFrame(substeps, density) {
    this._assertLive('stepFrame');
    this._assertNoFloorFilmOwnedBatch('stepFrame');
    if (!this._rootPipelines) throw new Error('root WGSL source required for stepFrame');
    if (!Array.isArray(substeps) || substeps.length < 1 || substeps.length > MAX_FRAME_SUBSTEPS) {
      throw new RangeError('frame requires 1..16 substeps');
    }
    const packets = substeps.map(parameters => {
      validatePackedParameters(parameters);
      return parameters.slice();
    });
    const settings = this._validateDensityParams(density);
    for (let i = 1; i < packets.length; i++) {
      const a = packets[i - 1], b = packets[i];
      if ([0, 1, 2].some(k => a[20 + k] !== b[12 + k])) {
        throw new RangeError('discontinuous frame vessel position');
      }
      const same = [0, 1, 2, 3].every(k => a[24 + k] === b[16 + k]);
      const opposite = [0, 1, 2, 3].every(k => a[24 + k] === -b[16 + k]);
      if (!same && !opposite) throw new RangeError('discontinuous frame vessel orientation');
    }
    const device = this._device, queue = device.queue, uniforms = [];
    const count = this._count, bytes = count * VEC4_BYTES;
    let encoder = null;
    try {
      const rootUniform = createMappedUniform(device, this._usage, 'liquid-root-params', 16,
        view => { new Uint32Array(view.buffer, view.byteOffset, 4)[0] = count; });
      uniforms.push(rootUniform);
      encoder = device.createCommandEncoder({ label: 'liquid-fluid-root-frame' });
      if (bytes > 0) {
        encoder.copyBufferToBuffer(this._committedPositions, 0, this._workingPositions, 0, bytes);
        encoder.copyBufferToBuffer(this._committedVelocities, 0, this._workingVelocities, 0, bytes);
      }
      encoder.copyBufferToBuffer(this._committedVessel, 0, this._workingVessel, 0, VESSEL_BYTES);
      for (let i = 0; i < packets.length; i++) {
        uniforms.push(...this._encodeSubstep(encoder, packets[i], settings, {
          inputPositions: this._workingPositions, inputVelocities: this._workingVelocities,
          inputVessel: this._workingVessel, outputPositions: this._workingPositions,
          outputVelocities: this._workingVelocities, outputVessel: this._workingVessel,
          clearStatus: i === 0,
        }));
      }
      const buffers = [rootUniform, this._status, this._workingPositions, this._workingVelocities,
        this._workingVessel, this._committedPositions, this._committedVelocities, this._committedVessel];
      const sizes = [16, STATUS_BYTES, bindingBytes(count), bindingBytes(count), VESSEL_BYTES,
        bindingBytes(count), bindingBytes(count), VESSEL_BYTES];
      const group = device.createBindGroup({ label: 'liquid-root-publication', layout: this._rootBindGroupLayout,
        entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer, offset: 0, size: sizes[binding] } })),
      });
      dispatchPass(encoder, this._rootPipelines[0], group, 1, 'liquid-root-validate');
      dispatchPass(encoder, this._rootPipelines[1], group, Math.max(1, workgroupsFor(count)), 'liquid-root-publish');
      queue.submit([encoder.finish()]);
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      this._invalidateFloorFilmStepReceipt();
      throw error;
    }
    // Default root-frame submit is not a deposit pair; drop any minted receipt.
    this._invalidateFloorFilmStepReceipt();
    this._observeSubmission(uniforms);
    return { status: this._status, capillaryStatus: this._capillary?.status ?? null,
      positions: this._committedPositions, velocities: this._committedVelocities,
      vessel: this._committedVessel, count, revision: this._revision };
  }

  _releaseResources() {
    this._capillary?.destroy();
    for (const buffer of this._tempUniforms) destroyQuiet(buffer);
    this._tempUniforms.clear();
    for (const buffer of this._persistent) destroyQuiet(buffer);
    this._persistent.length = 0;
  }

  dispose() {
    if (this._disposal) return this._disposal;
    if (this._floorFilmOwnedBatch) {
      return Promise.reject(new Error(
        'submit or discard pending floor-film encoder batch before dispose',
      ));
    }
    this._dead = true;
    if (this._persistent.length === 0) return Promise.resolve();
    this._disposal = (async () => {
      const pending = this._inflight.slice();
      const completion = this._device.queue.onSubmittedWorkDone();
      pending.push(Promise.resolve(completion));
      await Promise.all(pending);
      this._releaseResources();
    })().catch(error => {
      // Retain ownership and allow a later disposal to obtain a safe fence.
      this._disposal = null;
      throw error;
    });
    return this._disposal;
  }
}

async function createPipelines(device, layout, module, entries, labelPrefix) {
  const pipelines = [];
  for (const entryPoint of entries) {
    const descriptor = {
      label: `${labelPrefix}-${entryPoint}`,
      layout,
      compute: { module, entryPoint },
    };
    if (typeof device.createComputePipelineAsync === 'function') {
      pipelines.push(await device.createComputePipelineAsync(descriptor));
    } else {
      pipelines.push(device.createComputePipeline(descriptor));
    }
  }
  return pipelines;
}

function storageLayoutEntries(computeStage, readonlyBindings, bindingCount = 8) {
  const entries = [];
  for (let binding = 0; binding < bindingCount; binding++) {
    if (binding === 0) {
      entries.push({ binding, visibility: computeStage, buffer: { type: 'uniform' } });
    } else if (readonlyBindings.includes(binding)) {
      entries.push({ binding, visibility: computeStage, buffer: { type: 'read-only-storage' } });
    } else {
      entries.push({ binding, visibility: computeStage, buffer: { type: 'storage' } });
    }
  }
  return entries;
}

/**
 * @param {GPUDevice} device
 * @param {{contact:string,motion:string,density:string,frame:string}} sources
 * @param {{capacity:number,bucketCount:number,shaderStageCompute?:number,bufferUsage?:object}} options
 */
export async function createLiquidFluidGpu(device, sources, options = {}) {
  if (!device || typeof device !== 'object') {
    throw new TypeError('WebGPU device required');
  }
  if (!sources || typeof sources !== 'object') {
    throw new TypeError('WGSL source object required');
  }
  const { contact, motion, density, frame } = sources;
  for (const [name, source] of Object.entries({ contact, motion, density, frame })) {
    if (typeof source !== 'string' || source.length === 0) {
      throw new TypeError(`${name} WGSL source string required`);
    }
  }
  assertPositiveInt(options.capacity, 'capacity', MAX_CAPACITY);
  assertPositiveInt(options.bucketCount, 'bucketCount', MAX_BUCKETS);
  if (typeof device.queue?.onSubmittedWorkDone !== 'function') {
    throw new TypeError('queue.onSubmittedWorkDone required for resource retirement');
  }

  const capacity = options.capacity;
  const floorContactEvidence = options.floorContactEvidence === true;
  const floorFilmDeposit = options.floorFilmDeposit === true;
  const floorFilmDepositField = options.floorFilmDepositField === true;
  const floorFilmScene = options.floorFilmScene === true;
  if (floorFilmScene && (!floorFilmDeposit || !floorFilmDepositField)) {
    throw new RangeError('floorFilmScene requires floorFilmDeposit and floorFilmDepositField');
  }
  if (floorFilmDeposit && !floorContactEvidence) {
    throw new RangeError('floorFilmDeposit requires floorContactEvidence');
  }
  if (floorFilmDepositField && !floorFilmDeposit) {
    throw new RangeError('floorFilmDepositField requires floorFilmDeposit');
  }
  const floorFilmGameplayRetention = options.floorFilmGameplayRetention == null
    ? floorFilmScene === true
    : options.floorFilmGameplayRetention === true;
  if (floorFilmGameplayRetention && !floorFilmDeposit) {
    throw new RangeError('floorFilmGameplayRetention requires floorFilmDeposit');
  }
  let particleVolumeM3 = null;
  let depositCapacity = 0;
  let floorFilmSettleSpeedThresholdMps = null;
  let floorFilmGroundedMaxLocalY = null;
  let floorFilmGameplayRetentionPolicy = null;
  if (floorFilmDeposit) {
    particleVolumeM3 = assertAuthoredParticleVolumeM3(options.particleVolumeM3);
    depositCapacity = options.depositCapacity == null ? capacity : options.depositCapacity;
    assertPositiveInt(depositCapacity, 'depositCapacity', MAX_CAPACITY);
    if (typeof sources.deposit !== 'string' || sources.deposit.length === 0) {
      throw new TypeError('deposit WGSL source string required');
    }
  }
  if (floorFilmGameplayRetention) {
    const floorY = Math.fround(options.floorFilmFloorY == null ? 0 : options.floorFilmFloorY);
    assertFiniteNumber(floorY, 'floorFilmFloorY');
    floorFilmSettleSpeedThresholdMps = assertSettleSpeedThresholdMps(
      options.floorFilmSettleSpeedThresholdMps ?? FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS,
    );
    const clearance = options.floorFilmGroundedClearanceM == null
      ? Math.fround(options.particleRadiusM == null ? 0.02 : options.particleRadiusM)
      : Math.fround(options.floorFilmGroundedClearanceM);
    assertFiniteNumber(clearance, 'floorFilmGroundedClearanceM');
    floorFilmGroundedMaxLocalY = options.floorFilmGroundedMaxLocalY == null
      ? assertGroundedMaxLocalY(floorY + clearance)
      : assertGroundedMaxLocalY(options.floorFilmGroundedMaxLocalY);
    floorFilmGameplayRetentionPolicy = produceFloorFilmGameplayRetention({
      floorY,
      groundedMaxLocalY: floorFilmGroundedMaxLocalY,
      groundedClearanceM: clearance,
      settleSpeedThresholdMps: floorFilmSettleSpeedThresholdMps,
      particleVolumeM3,
    }).policy;
  }
  if (floorFilmDepositField) {
    if (typeof sources.depositField !== 'string' || sources.depositField.length === 0) {
      throw new TypeError('depositField WGSL source string required');
    }
  }
  const capillarity = options.capillarity == null ? null : Object.freeze({ ...options.capillarity });
  if (capillarity) {
    packSurfaceEnergyParameters(capacity, capillarity);
    if (capillarity.maxVisits != null && capillarity.maxVisits < capacity) throw new RangeError('capillary neighbor capacity');
    if (!sources.energy || !sources.kick) throw new TypeError('capillary energy and kick WGSL required');
  }
  const bucketCount = options.bucketCount;
  const computeStage = resolveComputeStage(options);
  const usage = resolveBufferUsage(options);
  const persistent = [];
  let created = false;
  let scopeOpen = false;
  let capillary;

  const track = (buffer) => {
    persistent.push(buffer);
    return buffer;
  };

  const cleanupPartial = () => {
    if (!created) {
      capillary?.destroy();
      for (const buffer of persistent) destroyQuiet(buffer);
      persistent.length = 0;
    }
  };

  try {
    if (typeof device.pushErrorScope === 'function') {
      device.pushErrorScope('validation');
      scopeOpen = true;
    }

    // Default keeps portable 7-storage motion ABI. Opt-in adds binding 8 (still ≤8 storage).
    const motionBindingCount = floorContactEvidence ? 9 : 8;
    const motionBindGroupLayout = device.createBindGroupLayout({
      label: floorContactEvidence ? 'liquid-fluid-motion-floor-evidence-bgl' : 'liquid-fluid-motion-bgl',
      entries: storageLayoutEntries(computeStage, [1, 2], motionBindingCount),
    });
    const densityBindGroupLayout = device.createBindGroupLayout({
      label: 'liquid-fluid-density-bgl',
      entries: storageLayoutEntries(computeStage, [1]),
    });
    const frameBindGroupLayout = device.createBindGroupLayout({
      label: 'liquid-fluid-frame-bgl',
      entries: storageLayoutEntries(computeStage, [1, 2, 3]),
    });

    const motionPipelineLayout = device.createPipelineLayout({
      label: floorContactEvidence ? 'liquid-fluid-motion-floor-evidence-pll' : 'liquid-fluid-motion-pll',
      bindGroupLayouts: [motionBindGroupLayout],
    });
    const densityPipelineLayout = device.createPipelineLayout({
      label: 'liquid-fluid-density-pll',
      bindGroupLayouts: [densityBindGroupLayout],
    });
    const framePipelineLayout = device.createPipelineLayout({
      label: 'liquid-fluid-frame-pll',
      bindGroupLayouts: [frameBindGroupLayout],
    });

    // Default: canonical raw (bindings 0..7). Opt-in: assemble evidence at markers.
    // Deposit inactive skips assemble only when floorFilmDeposit is on; raw ABI unchanged.
    let motionWgsl = floorContactEvidence
      ? assembleFloorContactEvidence(motion)
      : stripFloorContactEvidence(motion);
    motionWgsl = floorFilmDeposit
      ? assembleFloorFilmDepositMotion(motionWgsl)
      : stripFloorFilmDepositInactive(motionWgsl);
    const densityWgsl = floorFilmDeposit
      ? assembleFloorFilmDepositDensity(density)
      : stripFloorFilmDepositInactive(density);
    const motionSource = `${contact}\n${motionWgsl}`;
    const frameSource = `${contact}\n${frame}`;
    const motionModule = device.createShaderModule({
      label: floorFilmDeposit
        ? 'liquid-fluid-motion-floor-deposit-module'
        : (floorContactEvidence
          ? 'liquid-fluid-motion-floor-evidence-module'
          : 'liquid-fluid-motion-module'),
      code: motionSource,
    });
    const densityModule = device.createShaderModule({
      label: floorFilmDeposit
        ? 'liquid-fluid-density-floor-deposit-module'
        : 'liquid-fluid-density-module',
      code: densityWgsl,
    });
    const frameModule = device.createShaderModule({
      label: 'liquid-fluid-frame-module',
      code: frameSource,
    });

    let depositBindGroupLayout = null;
    let depositPipelines = null;
    let depositFieldBindGroupLayout = null;
    let depositFieldPipelines = null;
    if (floorFilmDeposit) {
      // Uniform + 8 storage (≤ portable maxStorageBuffersPerShaderStage): velocities at 8.
      depositBindGroupLayout = device.createBindGroupLayout({
        label: 'liquid-floor-film-deposit-bgl',
        entries: storageLayoutEntries(computeStage, [2, 3, 7, 8], 9),
      });
      const depositPipelineLayout = device.createPipelineLayout({
        label: 'liquid-floor-film-deposit-pll',
        bindGroupLayouts: [depositBindGroupLayout],
      });
      const depositModule = device.createShaderModule({
        label: 'liquid-floor-film-deposit-module',
        code: sources.deposit,
      });
      depositPipelines = await createPipelines(
        device,
        depositPipelineLayout,
        depositModule,
        FLOOR_FILM_DEPOSIT_ENTRIES,
        'liquid-floor-film-deposit',
      );
    }
    if (floorFilmDepositField) {
      // Bindings 0..6: uniform + staging/depositStatus RO + status/candidate/live/working RW.
      depositFieldBindGroupLayout = device.createBindGroupLayout({
        label: 'liquid-floor-film-deposit-field-bgl',
        entries: storageLayoutEntries(computeStage, [1, 2], 7),
      });
      const depositFieldPipelineLayout = device.createPipelineLayout({
        label: 'liquid-floor-film-deposit-field-pll',
        bindGroupLayouts: [depositFieldBindGroupLayout],
      });
      const depositFieldModule = device.createShaderModule({
        label: 'liquid-floor-film-deposit-field-module',
        code: sources.depositField,
      });
      depositFieldPipelines = await createPipelines(
        device,
        depositFieldPipelineLayout,
        depositFieldModule,
        FLOOR_FILM_DEPOSIT_FIELD_ENTRIES,
        'liquid-floor-film-deposit-field',
      );
    }

    const motionPipelines = await createPipelines(
      device,
      motionPipelineLayout,
      motionModule,
      MOTION_ENTRIES,
      'liquid-fluid-motion',
    );
    const densityPipelines = await createPipelines(
      device,
      densityPipelineLayout,
      densityModule,
      DENSITY_ENTRIES,
      'liquid-fluid-density',
    );
    const framePipelines = await createPipelines(
      device,
      framePipelineLayout,
      frameModule,
      FRAME_ENTRIES,
      'liquid-fluid-frame',
    );

    let rootBindGroupLayout, rootPipelines;
    if (sources.root != null) {
      if (typeof sources.root !== 'string' || !sources.root.trim()) throw new TypeError('root WGSL source required');
      rootBindGroupLayout = device.createBindGroupLayout({
        label: 'liquid-fluid-root-bgl', entries: storageLayoutEntries(computeStage, [2, 3, 4]),
      });
      const rootLayout = device.createPipelineLayout({ label: 'liquid-fluid-root-pll', bindGroupLayouts: [rootBindGroupLayout] });
      const rootModule = device.createShaderModule({ label: 'liquid-fluid-root-module', code: sources.root });
      rootPipelines = await createPipelines(device, rootLayout, rootModule, ROOT_ENTRIES, 'liquid-fluid-root');
    }

    const storageCopy = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
    const storageDst = usage.STORAGE | usage.COPY_DST;
    const storageOnly = usage.STORAGE;
    const particleBytes = capacity * VEC4_BYTES;

    const committedPositions = track(device.createBuffer({
      label: 'liquid-fluid-committed-positions',
      size: particleBytes,
      usage: storageCopy,
    }));
    const committedVelocities = track(device.createBuffer({
      label: 'liquid-fluid-committed-velocities',
      size: particleBytes,
      usage: storageCopy,
    }));
    const frozenPositions = track(device.createBuffer({
      label: 'liquid-fluid-frozen-positions',
      size: particleBytes,
      usage: storageDst,
    }));
    const frozenVelocities = track(device.createBuffer({
      label: 'liquid-fluid-frozen-velocities',
      size: particleBytes,
      usage: storageDst,
    }));
    const trialPositions = track(device.createBuffer({
      label: 'liquid-fluid-trial-positions',
      size: particleBytes,
      usage: storageCopy,
    }));
    const trialVelocities = track(device.createBuffer({
      label: 'liquid-fluid-trial-velocities',
      size: particleBytes,
      usage: storageOnly,
    }));
    const newTrialPositions = track(device.createBuffer({
      label: 'liquid-fluid-new-trial-positions',
      size: particleBytes,
      usage: storageCopy,
    }));
    const newTrialVelocities = track(device.createBuffer({
      label: 'liquid-fluid-new-trial-velocities',
      size: particleBytes,
      usage: storageOnly,
    }));
    const motionCandPositions = track(device.createBuffer({
      label: 'liquid-fluid-motion-cand-positions',
      size: particleBytes,
      usage: storageOnly,
    }));
    const motionCandVelocities = track(device.createBuffer({
      label: 'liquid-fluid-motion-cand-velocities',
      size: particleBytes,
      usage: storageOnly,
    }));
    const heads = track(device.createBuffer({
      label: 'liquid-fluid-heads',
      size: bucketCount * U32_BYTES,
      usage: storageOnly,
    }));
    const next = track(device.createBuffer({
      label: 'liquid-fluid-next',
      size: capacity * U32_BYTES,
      usage: storageOnly,
    }));
    const constraints = track(device.createBuffer({
      label: 'liquid-fluid-constraints',
      size: particleBytes,
      usage: storageOnly,
    }));
    const densityCorrected = track(device.createBuffer({
      label: 'liquid-fluid-density-corrected',
      size: particleBytes,
      usage: storageOnly,
    }));
    const densityPrivate = track(device.createBuffer({
      label: 'liquid-fluid-density-private',
      size: particleBytes,
      usage: storageOnly,
    }));
    const status = track(device.createBuffer({
      label: 'liquid-fluid-status',
      size: STATUS_BYTES,
      usage: storageOnly | usage.COPY_SRC,
    }));
    const frozenVessel = track(device.createBuffer({
      label: 'liquid-fluid-frozen-vessel',
      size: VESSEL_BYTES,
      usage: storageDst,
    }));
    const candidateVessel = track(device.createBuffer({
      label: 'liquid-fluid-candidate-vessel',
      size: VESSEL_BYTES,
      usage: storageOnly,
    }));
    const committedVessel = track(device.createBuffer({
      label: 'liquid-fluid-committed-vessel',
      size: VESSEL_BYTES,
      usage: storageCopy,
    }));
    const floorContactBits = floorContactEvidence
      ? track(device.createBuffer({
        label: 'liquid-fluid-floor-contact-bits',
        size: Math.max(capacity, 1) * U32_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const slotInactive = floorFilmDeposit
      ? track(device.createBuffer({
        label: 'liquid-fluid-slot-inactive',
        size: Math.max(capacity, 1) * U32_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const depositRequestBits = floorFilmDeposit
      ? track(device.createBuffer({
        label: 'liquid-fluid-deposit-request-bits',
        size: Math.max(capacity, 1) * U32_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const depositStaging = floorFilmDeposit
      ? track(device.createBuffer({
        label: 'liquid-fluid-deposit-staging',
        size: Math.max(depositCapacity, 1) * VEC4_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const depositStatus = floorFilmDeposit
      ? track(device.createBuffer({
        label: 'liquid-fluid-deposit-status',
        size: FLOOR_FILM_DEPOSIT_STATUS_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const floorFilmPacket = floorFilmDepositField
      ? track(device.createBuffer({
        label: 'liquid-floor-film-thickness-packet',
        size: FLOOR_FILM_PACKET_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const floorFilmPacketCandidate = floorFilmDepositField
      ? track(device.createBuffer({
        label: 'liquid-floor-film-thickness-candidate',
        size: FLOOR_FILM_PACKET_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const floorFilmFieldStatus = floorFilmDepositField
      ? track(device.createBuffer({
        label: 'liquid-floor-film-deposit-field-status',
        size: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
        usage: storageOnly | usage.COPY_SRC | usage.COPY_DST,
      }))
      : null;
    const floorFilmFieldWorking = floorFilmDepositField
      ? track(device.createBuffer({
        label: 'liquid-floor-film-deposit-field-working',
        size: Math.max(depositCapacity, 1) * VEC4_BYTES,
        usage: storageOnly | usage.COPY_DST,
      }))
      : null;
    const working = (label, size) => rootPipelines && track(device.createBuffer({ label, size, usage: storageCopy }));
    const workingPositions = working('liquid-fluid-working-positions', particleBytes);
    const workingVelocities = working('liquid-fluid-working-velocities', particleBytes);
    const workingVessel = working('liquid-fluid-working-vessel', VESSEL_BYTES);
    if (capillarity) {
      capillary = await createLiquidCapillaryGpu(device, { energy: sources.energy, kick: sources.kick },
        { capacity, bufferUsage: usage, shaderStageCompute: computeStage });
    }

    if (scopeOpen) {
      const validationError = await device.popErrorScope();
      scopeOpen = false;
      if (validationError) {
        throw validationError instanceof Error ? validationError
          : new Error(String(validationError.message ?? validationError));
      }
    }

    created = true;
    return new LiquidFluidGpu({
      _device: device,
      _capillary: capillary,
      _capillarity: capillarity,
      _usage: usage,
      _capacity: capacity,
      _bucketCount: bucketCount,
      _floorContactEvidence: floorContactEvidence,
      _floorContactBits: floorContactBits,
      _floorFilmDeposit: floorFilmDeposit,
      _floorFilmDepositField: floorFilmDepositField,
      _floorFilmScene: floorFilmScene,
      _floorFilmGameplayRetention: floorFilmGameplayRetention,
      _floorFilmSettleSpeedThresholdMps: floorFilmSettleSpeedThresholdMps,
      _floorFilmGroundedMaxLocalY: floorFilmGroundedMaxLocalY,
      _floorFilmGameplayRetentionPolicy: floorFilmGameplayRetentionPolicy,
      _floorFilmSceneId: options.floorFilmSceneId == null ? 'glass-liquid' : options.floorFilmSceneId,
      _floorFilmCellSizeM: Math.fround(
        options.floorFilmCellSizeM == null ? 0.008 : options.floorFilmCellSizeM,
      ),
      _floorFilmFloorY: Math.fround(options.floorFilmFloorY == null ? 0 : options.floorFilmFloorY),
      _floorFilmPose: Object.freeze(options.floorFilmPose == null
        ? { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }
        : { ...options.floorFilmPose }),
      _particleVolumeM3: particleVolumeM3,
      _depositCapacity: depositCapacity,
      _slotInactive: slotInactive,
      _depositRequestBits: depositRequestBits,
      _depositStaging: depositStaging,
      _depositStatus: depositStatus,
      _floorFilmPacket: floorFilmPacket,
      _floorFilmPacketCandidate: floorFilmPacketCandidate,
      _floorFilmFieldStatus: floorFilmFieldStatus,
      _floorFilmFieldWorking: floorFilmFieldWorking,
      _depositBindGroupLayout: depositBindGroupLayout,
      _depositPipelines: depositPipelines,
      _depositFieldBindGroupLayout: depositFieldBindGroupLayout,
      _depositFieldPipelines: depositFieldPipelines,
      _motionBindGroupLayout: motionBindGroupLayout,
      _densityBindGroupLayout: densityBindGroupLayout,
      _frameBindGroupLayout: frameBindGroupLayout,
      _motionPipelines: motionPipelines,
      _densityPipelines: densityPipelines,
      _framePipelines: framePipelines,
      _rootBindGroupLayout: rootBindGroupLayout,
      _rootPipelines: rootPipelines,
      _workingPositions: workingPositions,
      _workingVelocities: workingVelocities,
      _workingVessel: workingVessel,
      _committedPositions: committedPositions,
      _committedVelocities: committedVelocities,
      _frozenPositions: frozenPositions,
      _frozenVelocities: frozenVelocities,
      _trialPositions: trialPositions,
      _trialVelocities: trialVelocities,
      _newTrialPositions: newTrialPositions,
      _newTrialVelocities: newTrialVelocities,
      _motionCandPositions: motionCandPositions,
      _motionCandVelocities: motionCandVelocities,
      _heads: heads,
      _next: next,
      _constraints: constraints,
      _densityCorrected: densityCorrected,
      _densityPrivate: densityPrivate,
      _status: status,
      _frozenVessel: frozenVessel,
      _candidateVessel: candidateVessel,
      _committedVessel: committedVessel,
      _persistent: persistent,
    });
  } catch (error) {
    cleanupPartial();
    if (scopeOpen && typeof device.popErrorScope === 'function') {
      try {
        await device.popErrorScope();
      } catch {
        // Ignore nested scope errors while propagating the original failure.
      }
    }
    throw error;
  }
}

export const LiquidFluidGpuAbi = Object.freeze({
  MAX_FRAME_SUBSTEPS,
  ROOT_ENTRIES,
  MOTION_ENTRIES,
  DENSITY_ENTRIES,
  FRAME_ENTRIES,
  WORKGROUP,
  MOTION_PARAMS_BYTES,
  DENSITY_PARAMS_BYTES,
  PARAMS_FLOATS,
  STATUS_BYTES,
  STATUS_MOTION_OFFSET,
  STATUS_DENSITY_OFFSET,
  STATUS_SLICE_BYTES,
  VESSEL_BYTES,
  VESSEL_FLOATS,
  MAX_LOCAL_ABS,
  MAX_CAPACITY,
  MAX_BUCKETS,
  MAX_ANGULAR_PATH,
  FLOOR_CONTACT_EVIDENCE_ENABLE,
  FLOOR_CONTACT_EVIDENCE_CLEAR,
  FLOOR_FILM_DEPOSIT_ENABLE,
  FLOOR_FILM_DEPOSIT_CLEAR,
  FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION,
  FLOOR_FILM_DEPOSIT_REQUEST_GATE,
  FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS,
  FLOOR_FILM_SETTLE_SPEED_MAX_MPS,
  FLOOR_FILM_GAMEPLAY_RETENTION_KIND,
  FLOOR_FILM_DEPOSIT_PARAMS_BYTES,
  FLOOR_FILM_DEPOSIT_STATUS_BYTES,
  FLOOR_FILM_DEPOSIT_STATUS_FAIL,
  FLOOR_FILM_DEPOSIT_STATUS_COUNT,
  FLOOR_FILM_DEPOSIT_STATUS_CAPACITY,
  FLOOR_FILM_DEPOSIT_STATUS_RESERVED,
  FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3,
  FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3,
  FLOOR_FILM_DEPOSIT_ENTRIES,
  FLOOR_FILM_DEPOSIT_FIELD_ENTRIES,
  FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_ENABLE,
  FLOOR_FILM_PACKET_BYTES,
  FLOOR_FILM_SAME_STEP_RECEIPT_KIND,
  FLOOR_FILM_BATCH_HANDLE_KIND,
  FLOOR_FILM_DEPOSIT_FIELD_RECEIPT_KIND,
  FLOOR_FILM_STEP_STATUS_FAIL,
  FLOOR_FILM_STEP_STATUS_DENSITY_FAIL,
  FLOOR_FILM_STEP_STATUS_MOTION_FAIL,
  floorFilmAcceptedVolumeM3,
  packFloorFilmDepositRequestBitsFromRetention,
  classifyFloorFilmGameplayRetention,
  produceFloorFilmGameplayRetention,
  stripFloorContactEvidence,
  assembleFloorContactEvidence,
  stripFloorFilmDepositInactive,
  assembleFloorFilmDepositMotion,
  assembleFloorFilmDepositDensity,
  /**
   * Evidence-only seams: contact bits exist; volume/removal null.
   * Deposit opt-in exposes authored volume + GPU inactive-after-accepted-deposit.
   */
  PARTICLE_SLOT_LIFECYCLE: Object.freeze({
    slotIdentity: 'dense-index-0..count-1',
    authoritativeVolumeApi: null,
    removalApi: null,
    floorContactBitsBinding: 8,
    depositInactivePositionW: 0,
  }),
  BINDINGS: Object.freeze({
    motion: Object.freeze({
      params: 0,
      frozenPositions: 1,
      frozenVelocities: 2,
      candidatePositions: 3,
      candidateVelocities: 4,
      status: 5,
      publishedPositions: 6,
      publishedVelocities: 7,
      floorContactBits: 8, // assembled opt-in only; absent from canonical raw 0..7 ABI
    }),
    density: Object.freeze({
      params: 0,
      frozenPositions: 1,
      heads: 2,
      next: 3,
      constraints: 4,
      correctedPositions: 5,
      status: 6,
      privatePositions: 7,
    }),
    deposit: Object.freeze({
      params: 0,
      positions: 1,
      floorContactBits: 2,
      requestBits: 3,
      slotInactive: 4,
      staging: 5,
      status: 6,
      stepStatus: 7,
      velocities: 8, // committed solver velocity for gameplay settle (≤8 storage)
    }),
    depositField: Object.freeze({
      params: 0,
      staging: 1,
      depositStatus: 2,
      fieldStatus: 3,
      candidate: 4,
      livePacket: 5,
      working: 6,
    }),
    frame: Object.freeze({
      params: 0,
      binding1: 1,
      binding2: 2,
      binding3: 3,
      binding4: 4,
      status: 5,
      binding6: 6,
      binding7: 7,
    }),
  }),
});
