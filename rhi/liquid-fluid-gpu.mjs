/**
 * Portable WebGPU RHI owner for one combined GPU liquid substep
 * (motion + density iterations + frame bridge + vessel commit).
 * Schedules shared contact/motion/density/frame WGSL; not surface/optics/runtime acceptance.
 */

import { validateLiquidFloorPacket } from '../engine/water/floor-packet.mjs';
import { normalizePressureStrength } from '../engine/water/pbf-pressure.mjs';
import { packSurfaceEnergyParameters } from '../engine/water/surface-energy-reference.mjs';
import { createLiquidCapillaryGpu } from './liquid-capillary-gpu.mjs';
import { createLiquidBoundaryCapillaryGpu } from './liquid-boundary-capillary-gpu.mjs';
import { specializeContactMotion, specializeContactFrame } from '../engine/water/contact-reaction-source.mjs';
import { assembleDensityContactReaction } from '../engine/water/density-contact-source.mjs';
import { validateBoundaryCountSnapshot } from './liquid-boundary-count-gpu.mjs';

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

export function validateLiquidFluidMotionPacket(parameters) {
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

function writeMotionParamsBytes(view, parameters, count, maxWork) {
  const f32 = new Float32Array(view.buffer, view.byteOffset, PARAMS_FLOATS);
  f32.set(parameters);
  const u32 = new Uint32Array(view.buffer, view.byteOffset, 32);
  u32[28] = count >>> 0;
  u32[29] = maxWork >>> 0;
  u32[30] = 0;
  u32[31] = 0;
}

function densityContactCoefficient(mass, dt) {
  if (dt === 0) return 0;
  const coefficient = Math.fround(Math.fround(mass) / dt);
  if (!(coefficient >= 2 ** -126) || !Number.isFinite(coefficient))
    throw new RangeError('density contact coefficient outside normal positive f32');
  return coefficient;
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

function createMappedUniform(device, usage, label, size, fill) {
  if (typeof device.createBuffer !== 'function') {
    throw new TypeError('device.createBuffer required');
  }
  const mapped = device.createBuffer({
    label,
    size,
    usage: usage.UNIFORM,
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
    // Device loss is an alternative safe retirement signal, not a fence that
    // every normal disposal must await (it usually never resolves).
    if (this._device.lost?.then) {
      Promise.resolve(this._device.lost).then(() => {
        this._dead = true;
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

  _assertLive(op) {
    if (this._dead) throw new Error(`liquid fluid GPU ${op} after dispose`);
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

  _observeSubmission(uniforms, onFailure) {
    // Submission happened: own resources and revision even if fence querying throws.
    for (const buffer of uniforms) this._tempUniforms.add(buffer);
    this._revision += 1;
    let submitted;
    try { submitted = this._device.queue.onSubmittedWorkDone(); }
    catch (error) {
      throw error;
    }
    if (onFailure) this._track(Promise.resolve(submitted).then(undefined, onFailure));
    for (const buffer of uniforms) this._retireUniform(buffer, submitted);
  }

  upload(positions, velocities, vesselState, count) {
    this._assertLive('upload');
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
    return {
      count: this._count,
      revision: this._revision,
      positions: this._committedPositions,
      velocities: this._committedVelocities,
      vessel: this._committedVessel,
      status: this._status,
    };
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
    let boundary;
    if (this._boundaryEnergy) {
      const input = density.boundary;
      if (!input || !Number.isInteger(input.count) || input.count < 0
        || input.count > this._boundaryEnergy.boundaryCapacity) {
        throw new RangeError('boundary solid sample count');
      }
      const positions = input.positions;
      if (!positions || !Number.isInteger(positions.size) || positions.size % 16
        || positions.size < Math.max(16, input.count * 16)
        || positions.size > Math.max(16, this._boundaryEnergy.boundaryCapacity * 16)
        || !(positions.usage & this._usage.STORAGE)
        || (this._boundaryEnergy.poseFromVessel !== true && !(positions.usage & this._usage.COPY_SRC))) {
        throw new RangeError('boundary solid sample buffer');
      }
      if (this._persistent.includes(positions) || positions === this._boundaryCapillary.velocities
        || positions === this._boundaryCapillary.forces || positions === this._boundaryCapillary.status
        || positions === this._boundaryCapillary.reactionFeedback) {
        throw new RangeError('boundary solid sample aliases solver resources');
      }
      if (Math.fround(mass) < 2 ** -126) throw new RangeError('boundary normal pressure mass');
      let volumes;
      if (this._boundaryEnergy.weightedVolumes === true) {
        volumes = input.volumes;
        if (!volumes || !Number.isInteger(volumes.size) || volumes.size % 4
          || volumes.size < Math.max(4, input.count * 4)
          || volumes.size > Math.max(4, this._boundaryEnergy.boundaryCapacity * 4)
          || !(volumes.usage & this._usage.STORAGE) || !(volumes.usage & this._usage.COPY_SRC))
          throw new RangeError('boundary solid volume buffer');
        if (volumes === positions || this._persistent.includes(volumes)
          || volumes === this._boundaryCapillary.velocities || volumes === this._boundaryCapillary.forces
          || volumes === this._boundaryCapillary.status || volumes === this._boundaryCapillary.reactionFeedback)
          throw new RangeError('boundary solid volume aliases');
      } else if (input.volumes != null) throw new RangeError('solid volumes require weightedVolumes');
      if (this._boundaryEnergy.poseFromVessel === true) {
        if (!Number.isInteger(input.bodyCount) || input.bodyCount < 0 || input.bodyCount > input.count) {
          throw new RangeError('boundary body sample count');
        }
      } else if (input.bodyCount != null) {
        throw new RangeError('body-local samples require poseFromVessel');
      }
      let countSnapshot;
      if ((this._boundaryEnergy.dynamicCounts === true) !== (input.countSnapshot != null))
        throw RangeError('boundary dynamic count mode');
      if (input.countSnapshot != null) {
        const snapshot = input.countSnapshot;
        if (snapshot.countF !== this._count || snapshot.boundaryCapacity !== input.count)
          throw RangeError('boundary count snapshot count/limits mismatch');
        if (this._boundaryEnergy.poseFromVessel === true && snapshot.staticB !== input.bodyCount)
          throw RangeError('boundary count snapshot glass prefix mismatch');
        const buffer = validateBoundaryCountSnapshot(snapshot, this._usage,
          [...this._persistent, positions, volumes, this._boundaryCapillary.velocities,
            this._boundaryCapillary.forces, this._boundaryCapillary.status,
            this._boundaryCapillary.reactionFeedback]);
        countSnapshot = Object.freeze({ buffer, countF: snapshot.countF, staticB: snapshot.staticB,
          boundaryCapacity: snapshot.boundaryCapacity });
      }
      // The producer owns this frozen local-frame geometry through submission.
      boundary = Object.freeze({ positions, count: input.count, ...(this._boundaryEnergy.poseFromVessel === true
        ? { bodyCount: input.bodyCount } : {}), ...(volumes ? { volumes } : {}),
        ...(countSnapshot ? { countSnapshot } : {}) });
    } else if (density.boundary != null) {
      throw new RangeError('boundary energy must be configured for solid samples');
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
      boundary,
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
    validateLiquidFluidMotionPacket(parameters);
    const densityParams = this._validateDensityParams(density);
    const resolved = this._validateEndpoints(endpoints);
    const densityCoefficient = this._densityContactMotionPipelines
      ? densityContactCoefficient(densityParams.mass, parameters[3]) : 0;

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
      uniforms.push(createMappedUniform(
        device,
        usage,
        'liquid-fluid-motion-params',
        MOTION_PARAMS_BYTES,
        (view) => {
          writeMotionParamsBytes(view, parameters, count, maxWork);
          if (this._contactWorking)
            new Float32Array(view.buffer, view.byteOffset, 32)[30] = Math.fround(mass);
        },
      ));
      uniforms.push(createMappedUniform(
        device,
        usage,
        'liquid-fluid-static-params',
        MOTION_PARAMS_BYTES,
        (view) => {
          writeMotionParamsBytes(view, buildStaticParameters(parameters), count, maxWork);
          if (this._densityContactMotionPipelines && parameters[3] > 0) {
            new Float32Array(view.buffer, view.byteOffset, 32)[30] = densityCoefficient;
          }
        },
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

      const motionInitial = device.createBindGroup({
        label: 'liquid-fluid-motion-initial',
        layout: this._contactMotionLayout ?? this._motionBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: motionUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._frozenPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._boundaryCapillary?.velocities ?? this._capillary?.velocities ?? this._frozenVelocities, offset: 0, size: particleBinding } },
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
          ...(this._contactWorking ? [{ binding: 8, resource: { buffer: this._contactWorking } }] : []),
        ],
      });

      const densityContactActive = Boolean(this._densityContactMotionPipelines && parameters[3] > 0);
      const motionStatic = device.createBindGroup({
        label: 'liquid-fluid-motion-static',
        layout: densityContactActive ? this._contactMotionLayout : this._motionBindGroupLayout,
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
          ...(densityContactActive ? [{ binding: 8, resource: { buffer: this._contactWorking } }] : []),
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

      const reconstructGroup = device.createBindGroup({
        label: 'liquid-fluid-reconstruct-prediction', layout: this._contactFrameLayout ?? this._frameBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: motionUniform, offset: 0, size: MOTION_PARAMS_BYTES } },
          { binding: 1, resource: { buffer: this._predictionPositions, offset: 0, size: particleBinding } },
          { binding: 2, resource: { buffer: this._predictionVelocities, offset: 0, size: particleBinding } },
          { binding: 3, resource: { buffer: this._trialPositions, offset: 0, size: particleBinding } },
          { binding: 4, resource: { buffer: this._trialVelocities, offset: 0, size: particleBinding } },
          { binding: 5, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          { binding: 6, resource: { buffer: resolved.outputPositions, offset: 0, size: particleBinding } },
          { binding: 7, resource: { buffer: resolved.outputVelocities, offset: 0, size: particleBinding } },
          ...(this._contactWorking ? [{ binding: 8, resource: { buffer: this._contactWorking } }] : []),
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
      if (this._boundaryCapillary) {
        const kick = this._boundaryCapillary.encode(encoder, {
          positions: this._frozenPositions, velocities: this._frozenVelocities,
          count, dt: parameters[3], mass: density.mass, frameStatus: this._status,
          boundary: density.boundary,
          vessel: this._frozenVessel,
        });
        uniforms.push(...kick.uniforms);
      }
      const initialMotion = this._contactMotionPipelines ?? this._motionPipelines;
      dispatchPass(encoder, initialMotion[0], motionInitial, 1, 'liquid-fluid-clearMotion');
      dispatchPass(encoder, initialMotion[1], motionInitial, particleGroups, 'liquid-fluid-predictLiquid');
      dispatchPass(encoder, initialMotion[2], motionInitial, particleGroups, 'liquid-fluid-commitMotion');
      dispatchPass(encoder, foldMotion, bridgeFrame, 1, 'liquid-fluid-foldMotion-initial');
      if (particleBytes > 0) {
        encoder.copyBufferToBuffer(this._trialPositions, 0, this._predictionPositions, 0, particleBytes);
        encoder.copyBufferToBuffer(this._trialVelocities, 0, this._predictionVelocities, 0, particleBytes);
      }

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
        const staticPipelines = densityContactActive ? this._densityContactMotionPipelines : this._motionPipelines;
        dispatchPass(encoder, staticPipelines[0], motionStatic, 1, `liquid-fluid-static-clear-${iteration}`);
        dispatchPass(
          encoder,
          staticPipelines[1],
          motionStatic,
          particleGroups,
          `liquid-fluid-static-predict-${iteration}`,
        );
        dispatchPass(
          encoder,
          staticPipelines[2],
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

      dispatchPass(encoder, this._contactReconstruct ?? reconstructVelocity, reconstructGroup, particleGroups, 'liquid-fluid-reconstruct');
      dispatchPass(encoder, validateVesselCommit, commitVessel, 1, 'liquid-fluid-validateVesselCommit');
      dispatchPass(encoder, prepareVesselFrame, prepareVessel, 1, 'liquid-fluid-prepareVesselFrame');
      dispatchPass(encoder, commitFrame, bridgeFrame, particleGroups, 'liquid-fluid-commitFrame');
      dispatchPass(encoder, commitVesselFrame, commitVessel, 1, 'liquid-fluid-commitVesselFrame');

      return uniforms;
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      throw error;
    }
  }

  step(parameters, density) {
    this._assertLive('step');
    if (this._contactWorking) throw new Error('contact reaction requires stepFrame transaction');
    if (this._boundaryEnergy?.rigidReaction === true) throw new Error('rigid reaction requires stepFrame transaction');
    validateLiquidFluidMotionPacket(parameters);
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
    try {
      const encoder = device.createCommandEncoder({ label: 'liquid-fluid-step' });
      uniforms = this._encodeSubstep(encoder, parameters, density, publicEndpoints);
      const command = encoder.finish();
      queue.submit([command]);
    } catch (error) {
      this._destroyUniformBatch(uniforms);
      throw error;
    }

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
  stepFrame(substeps, density, { captureReaction = null, captureContactReaction = null } = {}) {
    this._assertLive('stepFrame');
    if (!this._rootPipelines) throw new Error('root WGSL source required for stepFrame');
    if (!Array.isArray(substeps) || substeps.length < 1 || substeps.length > MAX_FRAME_SUBSTEPS) {
      throw new RangeError('frame requires 1..16 substeps');
    }
    const packets = substeps.map(parameters => {
      validateLiquidFluidMotionPacket(parameters);
      return parameters.slice();
    });
    const settings = this._validateDensityParams(density);
    if (settings.boundary?.countSnapshot && packets.length !== 1)
      throw RangeError('dynamic boundary residency requires a fresh single-substep transaction');
    if (this._densityContactMotionPipelines) for (const packet of packets) {
      densityContactCoefficient(settings.mass, packet[3]);
    }
    if (this._contactWorking && Math.fround(settings.mass) < 2 ** -126)
      throw new RangeError('contact reaction requires normal positive f32 particle mass');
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
    const reactionEnabled = this._boundaryEnergy?.rigidReaction === true;
    // The two streams share frame/body identity but carry distinct impulses.
    if (captureReaction && captureContactReaction
      && captureReaction.queue === captureContactReaction.queue)
      throw new TypeError('contact and boundary reaction captures require separate queues');
    if (captureContactReaction !== null) {
      if (!this._contactImpulseFeedback || captureContactReaction?.queue?.device !== device
        || typeof captureContactReaction.queue.encodeCapture !== 'function')
        throw new TypeError('contact impulse capture requires enabled reduction and same-device queue');
      for (const key of ['ownerGeneration', 'bodyGeneration'])
        assertPositiveInt(captureContactReaction[key], `contact impulse ${key}`, 0xffffffff);
      assertPositiveInt(captureContactReaction.solverFrameGeneration ?? 1,
        'contact impulse solverFrameGeneration', 0xffffffff);
    }
    if (captureReaction !== null) {
      if (!reactionEnabled || captureReaction?.queue?.device !== device
        || typeof captureReaction.queue.encodeCapture !== 'function')
        throw new TypeError('rigid reaction capture requires a same-device feedback queue');
      for (const key of ['ownerGeneration', 'bodyGeneration'])
        assertPositiveInt(captureReaction[key], `rigid reaction ${key}`, 0xffffffff);
      assertPositiveInt(captureReaction.solverFrameGeneration ?? 1, 'rigid reaction solverFrameGeneration', 0xffffffff);
    }
    const anyReaction = reactionEnabled || Boolean(this._contactWorking);
    const frameId = anyReaction ? this._reactionFrameId + 1 : 0;
    if (anyReaction && (!Number.isInteger(frameId) || frameId > 0xffffffff))
      throw new RangeError('rigid reaction frame ID exhausted');
    const count = this._count, bytes = count * VEC4_BYTES;
    let reactionTicket = null;
    let contactTicket = null;
    try {
      const rootUniform = createMappedUniform(device, this._usage, 'liquid-root-params', 16,
        view => { new Uint32Array(view.buffer, view.byteOffset, 4)[0] = count; });
      uniforms.push(rootUniform);
      const encoder = device.createCommandEncoder({ label: 'liquid-fluid-root-frame' });
      if (this._contactWorking) encoder.clearBuffer(this._contactWorking);
      if (reactionEnabled) uniforms.push(...this._boundaryCapillary.beginReactionFrame(encoder).uniforms);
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
      let impulseGroup = null;
      if (this._contactImpulseFeedback) {
        const uniform = createMappedUniform(device, this._usage, 'liquid-contact-impulse-params', 16,
          view => new Uint32Array(view.buffer, view.byteOffset, 4).set([count, this._capacity, frameId, 0]));
        uniforms.push(uniform);
        const buffers = [uniform, this._contactWorking, this._contactImpulsePartials,
          this._contactImpulseWorking, this._status, this._contactImpulseFeedback];
        impulseGroup = device.createBindGroup({ label: 'liquid-contact-impulse-group',
          layout: this._contactImpulseLayout,
          entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
        });
        dispatchPass(encoder, this._contactImpulsePipelines[0], impulseGroup,
          Math.max(1, workgroupsFor(count)), 'liquid-contact-impulse-partials');
        dispatchPass(encoder, this._contactImpulsePipelines[1], impulseGroup, 1,
          'liquid-contact-impulse-sum');
      }
      dispatchPass(encoder, this._rootPipelines[0], group, 1, 'liquid-root-validate');
      if (reactionEnabled) uniforms.push(...this._boundaryCapillary.validateReaction(encoder, this._status).uniforms);
      dispatchPass(encoder, this._rootPipelines[1], group, Math.max(1, workgroupsFor(count)), 'liquid-root-publish');
      if (impulseGroup) dispatchPass(encoder, this._contactImpulsePipelines[2], impulseGroup, 1,
        'liquid-contact-impulse-publish');
      if (this._contactWorking) {
        const uniform = createMappedUniform(device, this._usage, 'liquid-contact-publication-params',
          MOTION_PARAMS_BYTES, view => {
            writeMotionParamsBytes(view, packets.at(-1), count, settings.maxWork);
            new Float32Array(view.buffer, view.byteOffset, 32)[30] = Math.fround(settings.mass);
          });
        uniforms.push(uniform);
        const contactBuffers = [uniform, this._frozenPositions, this._frozenVelocities,
          this._motionCandPositions, this._motionCandVelocities, this._status,
          this._contactPublished, this._newTrialVelocities, this._contactWorking];
        const contactGroup = device.createBindGroup({ label: 'liquid-contact-root-publication',
          layout: this._contactMotionLayout,
          entries: contactBuffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
        });
        dispatchPass(encoder, this._contactPublish, contactGroup, Math.max(1, workgroupsFor(count)),
          'liquid-contact-root-publish');
      }
      if (reactionEnabled) uniforms.push(...this._boundaryCapillary.publishReaction(encoder, this._status, frameId).uniforms);
      if (captureReaction) reactionTicket = captureReaction.queue.encodeCapture(encoder, {
        buffer: this._boundaryCapillary.reactionFeedback, frameId,
        ownerGeneration: captureReaction.ownerGeneration, bodyGeneration: captureReaction.bodyGeneration,
        solverFrameGeneration: captureReaction.solverFrameGeneration ?? 1,
      });
      if (captureContactReaction) contactTicket = captureContactReaction.queue.encodeCapture(encoder, {
        buffer: this._contactImpulseFeedback, frameId,
        ownerGeneration: captureContactReaction.ownerGeneration,
        bodyGeneration: captureContactReaction.bodyGeneration,
        solverFrameGeneration: captureContactReaction.solverFrameGeneration ?? 1,
      });
      queue.submit([encoder.finish()]);
      reactionTicket?.markSubmitted();
      contactTicket?.markSubmitted();
      if (anyReaction) this._reactionFrameId = frameId;
    } catch (error) {
      reactionTicket?.cancel();
      contactTicket?.cancel();
      this._destroyUniformBatch(uniforms);
      throw error;
    }
    try { this._observeSubmission(uniforms, () => { reactionTicket?.cancel(); contactTicket?.cancel(); }); }
    catch (error) { reactionTicket?.cancel(); contactTicket?.cancel(); throw error; }
    return { status: this._status, capillaryStatus: this._boundaryCapillary?.status ?? this._capillary?.status ?? null,
      boundaryDiagnostics: this._boundaryCapillary ? Object.freeze({
        candidateForces: this._boundaryCapillary.forces, status: this._boundaryCapillary.status,
      }) : null,
      boundaryReaction: reactionEnabled ? Object.freeze({ buffer: this._boundaryCapillary.reactionFeedback, frameId,
        momentReference: 'solver-origin-v1', snapshot: reactionTicket }) : null,
      contactReaction: this._contactWorking ? Object.freeze({ buffer: this._contactPublished,
        count, stride: 32, frameId, momentReference: 'solver-origin-v1',
        impulse: this._contactImpulseFeedback ? Object.freeze({ buffer: this._contactImpulseFeedback,
          snapshot: contactTicket }) : null,
        phases: this._densityContactMotionPipelines ? 'initial-ccd-density-constraint-and-terminal-projection'
          : 'initial-ccd-and-terminal-projection',
        includesDensityConstraint: Boolean(this._densityContactMotionPipelines), includesPressure: false }) : null,
      positions: this._committedPositions, velocities: this._committedVelocities,
      vessel: this._committedVessel, count, revision: this._revision };
  }

  _releaseResources() {
    this._capillary?.destroy();
    this._boundaryCapillary?.destroy();
    for (const buffer of this._tempUniforms) destroyQuiet(buffer);
    this._tempUniforms.clear();
    for (const buffer of this._persistent) destroyQuiet(buffer);
    this._persistent.length = 0;
  }

  dispose() {
    if (this._disposal) return this._disposal;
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

function storageLayoutEntries(computeStage, readonlyBindings) {
  const entries = [];
  for (let binding = 0; binding < 8; binding++) {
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
  const contactReaction = options.contactReaction ?? false;
  if (typeof contactReaction !== 'boolean') throw new TypeError('contactReaction must be boolean');
  if (contactReaction && !sources.root) throw new TypeError('contact reaction requires root publication');
  const densityContactReaction = options.densityContactReaction ?? false;
  if (typeof densityContactReaction !== 'boolean') throw new TypeError('densityContactReaction must be boolean');
  if (densityContactReaction && !contactReaction) throw new TypeError('density contact requires contact reaction');
  const contactImpulse = options.contactImpulse ?? false;
  if (typeof contactImpulse !== 'boolean') throw new TypeError('contactImpulse must be boolean');
  if (contactImpulse && (!contactReaction || typeof sources.contactImpulse !== 'string'
    || !sources.contactImpulse.trim())) throw new TypeError('contact impulse requires contact reaction and shared WGSL');
  const capillarity = options.capillarity == null ? null : Object.freeze({ ...options.capillarity });
  const boundaryEnergy = options.boundaryEnergy == null ? null : Object.freeze({ ...options.boundaryEnergy });
  if (boundaryEnergy && capillarity) throw new RangeError('choose one capillary model, not two force kicks');
  if (boundaryEnergy && !sources.root) throw new TypeError('boundary coupling requires root publication');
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
  let boundaryCapillary;

  const track = (buffer) => {
    persistent.push(buffer);
    return buffer;
  };

  const cleanupPartial = () => {
    if (!created) {
      capillary?.destroy();
      boundaryCapillary?.destroy();
      for (const buffer of persistent) destroyQuiet(buffer);
      persistent.length = 0;
    }
  };

  try {
    if (typeof device.pushErrorScope === 'function') {
      device.pushErrorScope('validation');
      scopeOpen = true;
    }

    const motionBindGroupLayout = device.createBindGroupLayout({
      label: 'liquid-fluid-motion-bgl',
      entries: storageLayoutEntries(computeStage, [1, 2]),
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
      label: 'liquid-fluid-motion-pll',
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

    const motionSource = `${contact}\n${motion}`;
    const frameSource = `${contact}\n${frame}`;
    const motionModule = device.createShaderModule({
      label: 'liquid-fluid-motion-module',
      code: motionSource,
    });
    const densityModule = device.createShaderModule({
      label: 'liquid-fluid-density-module',
      code: density,
    });
    const frameModule = device.createShaderModule({
      label: 'liquid-fluid-frame-module',
      code: frameSource,
    });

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
    let contactMotionLayout = null, contactFrameLayout = null;
    let contactMotionPipelines = null, contactReconstruct = null, contactPublish = null;
    let densityContactMotionPipelines = null;
    let contactImpulseLayout = null, contactImpulsePipelines = null;
    if (contactImpulse) {
      contactImpulseLayout = device.createBindGroupLayout({ label: 'liquid-contact-impulse-bgl',
        entries: Array.from({ length: 6 }, (_, binding) => ({ binding, visibility: computeStage,
          buffer: { type: binding === 0 ? 'uniform' : binding === 1 ? 'read-only-storage' : 'storage' } })),
      });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [contactImpulseLayout] });
      const module = device.createShaderModule({ label: 'liquid-contact-impulse-module', code: sources.contactImpulse });
      contactImpulsePipelines = await createPipelines(device, layout, module,
        ['reduceContactPartials', 'sumContactImpulse', 'publishContactImpulse'], 'liquid-contact-impulse');
    }
    if (contactReaction) {
      const layout = (label, readonly) => device.createBindGroupLayout({ label,
        entries: [...storageLayoutEntries(computeStage, readonly),
          { binding: 8, visibility: computeStage, buffer: { type: 'storage' } }],
      });
      contactMotionLayout = layout('liquid-contact-motion-bgl', [1, 2]);
      contactFrameLayout = layout('liquid-contact-frame-bgl', [1, 2, 3]);
      const motionLayout = device.createPipelineLayout({ bindGroupLayouts: [contactMotionLayout] });
      const frameLayout = device.createPipelineLayout({ bindGroupLayouts: [contactFrameLayout] });
      const contactMotionModule = device.createShaderModule({ label: 'liquid-contact-motion-module',
        code: `${contact}\n${specializeContactMotion(motion)}` });
      const contactFrameModule = device.createShaderModule({ label: 'liquid-contact-frame-module',
        code: `${contact}\n${specializeContactFrame(frame)}` });
      const motionEntries = await createPipelines(device, motionLayout, contactMotionModule,
        [...MOTION_ENTRIES, 'publishContactReaction'], 'liquid-contact-motion');
      contactMotionPipelines = motionEntries.slice(0, 3);
      contactPublish = motionEntries[3];
      if (densityContactReaction) {
        const module = device.createShaderModule({ label: 'liquid-density-contact-module',
          code: assembleDensityContactReaction(contact, motion) });
        densityContactMotionPipelines = await createPipelines(device, motionLayout, module,
          MOTION_ENTRIES, 'liquid-density-contact');
      }
      [contactReconstruct] = await createPipelines(device, frameLayout, contactFrameModule,
        ['reconstructVelocity'], 'liquid-contact-frame');
    }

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
      usage: boundaryEnergy ? storageCopy : storageDst,
    }));
    const frozenVelocities = track(device.createBuffer({
      label: 'liquid-fluid-frozen-velocities',
      size: particleBytes,
      usage: boundaryEnergy ? storageCopy : storageDst,
    }));
    const trialPositions = track(device.createBuffer({
      label: 'liquid-fluid-trial-positions',
      size: particleBytes,
      usage: storageCopy,
    }));
    const trialVelocities = track(device.createBuffer({
      label: 'liquid-fluid-trial-velocities',
      size: particleBytes,
      usage: storageCopy,
    }));
    const predictionPositions = track(device.createBuffer({
      label: 'liquid-fluid-prediction-positions', size: particleBytes, usage: storageDst,
    }));
    const predictionVelocities = track(device.createBuffer({
      label: 'liquid-fluid-prediction-velocities', size: particleBytes, usage: storageDst,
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
      usage: boundaryEnergy?.poseFromVessel === true ? storageCopy : storageDst,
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
    const working = (label, size) => rootPipelines && track(device.createBuffer({ label, size, usage: storageCopy }));
    const workingPositions = working('liquid-fluid-working-positions', particleBytes);
    const workingVelocities = working('liquid-fluid-working-velocities', particleBytes);
    const workingVessel = working('liquid-fluid-working-vessel', VESSEL_BYTES);
    const contactWorking = contactReaction ? track(device.createBuffer({ label: 'liquid-contact-working',
      size: capacity * 32, usage: storageOnly | usage.COPY_DST })) : null;
    const contactPublished = contactReaction ? track(device.createBuffer({ label: 'liquid-contact-published',
      size: capacity * 32, usage: storageOnly | usage.COPY_SRC })) : null;
    const impulseBuffer = (label, size, extra = 0) => contactImpulse
      ? track(device.createBuffer({ label, size, usage: storageOnly | extra })) : null;
    const contactImpulsePartials = impulseBuffer('liquid-contact-impulse-partials', Math.ceil(capacity / 64) * 32);
    const contactImpulseWorking = impulseBuffer('liquid-contact-impulse-working', 32);
    const contactImpulseFeedback = impulseBuffer('liquid-contact-impulse-feedback', 48, usage.COPY_SRC);
    if (capillarity) {
      capillary = await createLiquidCapillaryGpu(device, { energy: sources.energy, kick: sources.kick },
        { capacity, bufferUsage: usage, shaderStageCompute: computeStage });
    }
    if (boundaryEnergy) {
      boundaryCapillary = await createLiquidBoundaryCapillaryGpu(device, sources,
        { ...boundaryEnergy, fluidCapacity: capacity, bufferUsage: usage, shaderStageCompute: computeStage });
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
      _boundaryCapillary: boundaryCapillary,
      _boundaryEnergy: boundaryEnergy,
      _reactionFrameId: 0,
      _contactMotionLayout: contactMotionLayout,
      _contactFrameLayout: contactFrameLayout,
      _contactMotionPipelines: contactMotionPipelines,
      _densityContactMotionPipelines: densityContactMotionPipelines,
      _contactReconstruct: contactReconstruct,
      _contactPublish: contactPublish,
      _contactWorking: contactWorking,
      _contactPublished: contactPublished,
      _contactImpulseLayout: contactImpulseLayout,
      _contactImpulsePipelines: contactImpulsePipelines,
      _contactImpulsePartials: contactImpulsePartials,
      _contactImpulseWorking: contactImpulseWorking,
      _contactImpulseFeedback: contactImpulseFeedback,
      _usage: usage,
      _capacity: capacity,
      _bucketCount: bucketCount,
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
      _predictionPositions: predictionPositions,
      _predictionVelocities: predictionVelocities,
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
