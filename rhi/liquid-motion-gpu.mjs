/**
 * Portable WebGPU RHI owner for one GPU liquid-motion clear/predict/commit step.
 * Schedules shared liquid-motion WGSL; does not claim density, surface, or vessel commit.
 */

import { validateLiquidFloorPacket } from '../engine/water/floor-packet.mjs';

const ENTRY_POINTS = Object.freeze([
  'clearMotion',
  'predictLiquid',
  'commitMotion',
]);

const WORKGROUP = 64;
const PARAMS_BYTES = 128;
const PARAMS_FLOATS = 28;
const STATUS_BYTES = 16;
const VEC4_BYTES = 16;
/** Coarse world-input guard; solver-local meters only. */
const MAX_LOCAL_ABS = 4096;
const MAX_CAPACITY = 8192;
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
  if (dt === 0) {
    const a = Array.from(parameters.slice(16, 20));
    const b = Array.from(parameters.slice(24, 28));
    const an = Math.hypot(...a), bn = Math.hypot(...b);
    const sign = a.reduce((sum, v, k) => sum + v * b[k], 0) < 0 ? -1 : 1;
    if (angularPath !== 0 || [0, 1, 2].some(k => parameters[12 + k] !== parameters[20 + k])
      || a.some((v, k) => v / an !== sign * b[k] / bn)) {
      throw new RangeError('paused step cannot move the vessel');
    }
  }
}

function writeParamsBytes(view, parameters, count, maxWork) {
  const f32 = new Float32Array(view.buffer, view.byteOffset, PARAMS_FLOATS);
  f32.set(parameters);
  const u32 = new Uint32Array(view.buffer, view.byteOffset, 32);
  u32[28] = count >>> 0;
  u32[29] = maxWork >>> 0;
  u32[30] = 0;
  u32[31] = 0;
}

function createImmutableParams(device, usage, parameters, count, maxWork) {
  if (typeof device.createBuffer !== 'function') {
    throw new TypeError('device.createBuffer required');
  }
  const mapped = device.createBuffer({
    label: 'liquid-motion-params',
    size: PARAMS_BYTES,
    usage: usage.UNIFORM,
    mappedAtCreation: true,
  });
  try {
    const range = mapped.getMappedRange();
    writeParamsBytes(new Uint8Array(range), parameters, count, maxWork);
    mapped.unmap();
    return mapped;
  } catch (error) {
    destroyQuiet(mapped);
    throw error;
  }
}

class LiquidMotionGpu {
  constructor(state) {
    Object.assign(this, state);
    this._dead = false;
    this._count = 0;
    this._revision = 0;
    this._inflight = [];
    this._tempUniforms = new Set();
  }

  get capacity() {
    return this._capacity;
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
    return this._publishedPositions;
  }

  get velocities() {
    return this._publishedVelocities;
  }

  _assertLive(op) {
    if (this._dead) throw new Error(`liquid motion GPU ${op} after dispose`);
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
    const done = Promise.resolve(afterSubmit).then(retire, retire);
    this._track(done);
  }

  upload(positions, velocities, count) {
    this._assertLive('upload');
    assertNonNegInt(count, 'count', this._capacity);
    validateUploadVec4(positions, count, { checkLocal: true, label: 'positions' });
    validateUploadVec4(velocities, count, { checkLocal: false, label: 'velocities' });

    const bytes = count * VEC4_BYTES;
    if (bytes > 0) {
      this._device.queue.writeBuffer(
        this._publishedPositions,
        0,
        positions.buffer,
        positions.byteOffset,
        bytes,
      );
      this._device.queue.writeBuffer(
        this._publishedVelocities,
        0,
        velocities.buffer,
        velocities.byteOffset,
        bytes,
      );
    }
    this._count = count;
    this._revision += 1;
    return {
      count: this._count,
      revision: this._revision,
      positions: this._publishedPositions,
      velocities: this._publishedVelocities,
    };
  }

  step(parameters, maxWork) {
    this._assertLive('step');
    validatePackedParameters(parameters);
    assertPositiveInt(maxWork, 'maxWork', MAX_CAPACITY);

    const count = this._count;
    const usage = this._usage;
    const device = this._device;
    const queue = device.queue;

    const uniform = createImmutableParams(device, usage, parameters, count, maxWork);

    let encoder;
    try {
      encoder = device.createCommandEncoder({ label: 'liquid-motion-step' });
      const particleBytes = Math.max(count, 0) * VEC4_BYTES;
      if (particleBytes > 0) {
        encoder.copyBufferToBuffer(
          this._publishedPositions,
          0,
          this._frozenPositions,
          0,
          particleBytes,
        );
        encoder.copyBufferToBuffer(
          this._publishedVelocities,
          0,
          this._frozenVelocities,
          0,
          particleBytes,
        );
      }

      const particleBinding = bindingBytes(count);
      const bindGroup = device.createBindGroup({
        label: 'liquid-motion-bind-group',
        layout: this._bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniform, offset: 0, size: PARAMS_BYTES } },
          {
            binding: 1,
            resource: { buffer: this._frozenPositions, offset: 0, size: particleBinding },
          },
          {
            binding: 2,
            resource: { buffer: this._frozenVelocities, offset: 0, size: particleBinding },
          },
          {
            binding: 3,
            resource: { buffer: this._candidatePositions, offset: 0, size: particleBinding },
          },
          {
            binding: 4,
            resource: { buffer: this._candidateVelocities, offset: 0, size: particleBinding },
          },
          { binding: 5, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          {
            binding: 6,
            resource: { buffer: this._publishedPositions, offset: 0, size: particleBinding },
          },
          {
            binding: 7,
            resource: { buffer: this._publishedVelocities, offset: 0, size: particleBinding },
          },
        ],
      });

      const particleGroups = workgroupsFor(count);
      for (let i = 0; i < ENTRY_POINTS.length; i++) {
        const pass = encoder.beginComputePass({ label: `liquid-motion-${ENTRY_POINTS[i]}` });
        pass.setPipeline(this._pipelines[i]);
        pass.setBindGroup(0, bindGroup);
        const groups = i === 0 ? 1 : particleGroups;
        pass.dispatchWorkgroups(groups, 1, 1);
        pass.end();
      }

      const command = encoder.finish();
      queue.submit([command]);
    } catch (error) {
      destroyQuiet(uniform);
      throw error;
    }

    const submitted = queue.onSubmittedWorkDone();
    this._retireUniform(uniform, submitted);
    this._revision += 1;

    return {
      status: this._status,
      positions: this._publishedPositions,
      velocities: this._publishedVelocities,
      count,
      revision: this._revision,
    };
  }

  dispose() {
    if (this._dead) return this._disposal;
    this._dead = true;
    this._disposal = (async () => {
      const pending = this._inflight.slice();
      pending.push(Promise.resolve(this._device.queue.onSubmittedWorkDone()).catch(() => undefined));
      await Promise.all(pending);
      for (const buffer of this._tempUniforms) destroyQuiet(buffer);
      this._tempUniforms.clear();
      for (const buffer of this._persistent) destroyQuiet(buffer);
      this._persistent.length = 0;
    })();
    return this._disposal;
  }
}

async function createPipelines(device, layout, module) {
  const pipelines = [];
  for (const entryPoint of ENTRY_POINTS) {
    const descriptor = {
      label: `liquid-motion-${entryPoint}`,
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

/**
 * @param {GPUDevice} device
 * @param {string} source shared helper+wrapper WGSL, concatenated by the caller and loaded verbatim
 * @param {{capacity:number,shaderStageCompute?:number,bufferUsage?:object}} options
 */
export async function createLiquidMotionGpu(device, source, options = {}) {
  if (!device || typeof device !== 'object') {
    throw new TypeError('WebGPU device required');
  }
  if (typeof source !== 'string' || source.length === 0) {
    throw new TypeError('WGSL source string required');
  }
  assertPositiveInt(options.capacity, 'capacity', MAX_CAPACITY);
  if (typeof device.queue?.onSubmittedWorkDone !== 'function') {
    throw new TypeError('queue.onSubmittedWorkDone required for resource retirement');
  }

  const capacity = options.capacity;
  const computeStage = resolveComputeStage(options);
  const usage = resolveBufferUsage(options);
  const persistent = [];
  let created = false;
  let scopeOpen = false;

  const track = (buffer) => {
    persistent.push(buffer);
    return buffer;
  };

  const cleanupPartial = () => {
    if (!created) {
      for (const buffer of persistent) destroyQuiet(buffer);
      persistent.length = 0;
    }
  };

  try {
    if (typeof device.pushErrorScope === 'function') {
      device.pushErrorScope('validation');
      scopeOpen = true;
    }

    const bindGroupLayout = device.createBindGroupLayout({
      label: 'liquid-motion-bgl',
      entries: [
        { binding: 0, visibility: computeStage, buffer: { type: 'uniform' } },
        { binding: 1, visibility: computeStage, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: computeStage, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 4, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 5, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 6, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 7, visibility: computeStage, buffer: { type: 'storage' } },
      ],
    });

    const pipelineLayout = device.createPipelineLayout({
      label: 'liquid-motion-pll',
      bindGroupLayouts: [bindGroupLayout],
    });

    const module = device.createShaderModule({
      label: 'liquid-motion-module',
      code: source,
    });

    const pipelines = await createPipelines(device, pipelineLayout, module);

    const storageCopy = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
    const storageDst = usage.STORAGE | usage.COPY_DST;
    const storageOnly = usage.STORAGE;
    const particleBytes = capacity * VEC4_BYTES;

    const publishedPositions = track(device.createBuffer({
      label: 'liquid-motion-published-positions',
      size: particleBytes,
      usage: storageCopy,
    }));
    const publishedVelocities = track(device.createBuffer({
      label: 'liquid-motion-published-velocities',
      size: particleBytes,
      usage: storageCopy,
    }));
    const frozenPositions = track(device.createBuffer({
      label: 'liquid-motion-frozen-positions',
      size: particleBytes,
      usage: storageDst,
    }));
    const frozenVelocities = track(device.createBuffer({
      label: 'liquid-motion-frozen-velocities',
      size: particleBytes,
      usage: storageDst,
    }));
    const candidatePositions = track(device.createBuffer({
      label: 'liquid-motion-candidate-positions',
      size: particleBytes,
      usage: storageOnly,
    }));
    const candidateVelocities = track(device.createBuffer({
      label: 'liquid-motion-candidate-velocities',
      size: particleBytes,
      usage: storageOnly,
    }));
    const status = track(device.createBuffer({
      label: 'liquid-motion-status',
      size: STATUS_BYTES,
      usage: storageOnly | usage.COPY_SRC,
    }));

    if (scopeOpen) {
      const validationError = await device.popErrorScope();
      scopeOpen = false;
      if (validationError) {
        throw validationError instanceof Error ? validationError
          : new Error(String(validationError.message ?? validationError));
      }
    }

    created = true;
    return new LiquidMotionGpu({
      _device: device,
      _usage: usage,
      _capacity: capacity,
      _bindGroupLayout: bindGroupLayout,
      _pipelines: pipelines,
      _publishedPositions: publishedPositions,
      _publishedVelocities: publishedVelocities,
      _frozenPositions: frozenPositions,
      _frozenVelocities: frozenVelocities,
      _candidatePositions: candidatePositions,
      _candidateVelocities: candidateVelocities,
      _status: status,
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

export const LiquidMotionGpuAbi = Object.freeze({
  ENTRY_POINTS,
  WORKGROUP,
  PARAMS_BYTES,
  PARAMS_FLOATS,
  STATUS_BYTES,
  MAX_LOCAL_ABS,
  MAX_CAPACITY,
  MAX_ANGULAR_PATH,
  BINDINGS: Object.freeze({
    params: 0,
    frozenPositions: 1,
    frozenVelocities: 2,
    candidatePositions: 3,
    candidateVelocities: 4,
    status: 5,
    publishedPositions: 6,
    publishedVelocities: 7,
  }),
});
