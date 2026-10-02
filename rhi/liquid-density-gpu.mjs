/**
 * Portable WebGPU RHI owner for one GPU liquid-density Jacobi iteration.
 * Schedules shared liquid-density WGSL; does not claim solver/contact/surface completion.
 */

const ENTRY_POINTS = Object.freeze([
  'clearCells',
  'buildCells',
  'densityLambda',
  'projectPositions',
  'commitPositions',
]);

const WORKGROUP = 64;
const PARAMS_BYTES = 32;
const STATUS_BYTES = 16;
const VEC4_BYTES = 16;
const U32_BYTES = 4;
/** Coarse world-input guard; the shader separately validates position/h cells. */
const MAX_LOCAL_ABS = 4096;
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

function assertFinitePositive(value, name, allowZero = false) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be finite`);
  }
  if (allowZero ? value < 0 : value <= 0) {
    throw new RangeError(`${name} must be ${allowZero ? 'nonnegative' : 'positive'}`);
  }
  const packed = Math.fround(value);
  if (!Number.isFinite(packed) || (value > 0 && packed <= 0)) {
    throw new RangeError(`${name} is outside float32 range`);
  }
}

function workgroupsFor(lanes) {
  return Math.max(0, Math.ceil(lanes / WORKGROUP));
}

function destroyQuiet(resource) {
  try {
    resource?.destroy?.();
  } catch {
    // Best-effort cleanup during partial failure.
  }
}

function validateUploadPositions(data, count) {
  if (!(data instanceof Float32Array)) {
    throw new TypeError('positions must be Float32Array vec4');
  }
  const need = count * 4;
  if (data.length < need) {
    throw new RangeError('partial particle payload rejected');
  }
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const x = data[o];
    const y = data[o + 1];
    const z = data[o + 2];
    const w = data[o + 3];
    if (![x, y, z, w].every(Number.isFinite)) {
      throw new RangeError('particle coordinates must be finite');
    }
    if (Math.abs(x) > MAX_LOCAL_ABS || Math.abs(y) > MAX_LOCAL_ABS || Math.abs(z) > MAX_LOCAL_ABS) {
      throw new RangeError('world-scale positions rejected as local without rebasing');
    }
  }
}

function writeParamsBytes(view, count, bucketCount, maxVisits, h, mass, restDensity, epsilon) {
  const u32 = new Uint32Array(view.buffer, view.byteOffset, 8);
  const f32 = new Float32Array(view.buffer, view.byteOffset, 8);
  u32[0] = count >>> 0;
  u32[1] = bucketCount >>> 0;
  u32[2] = maxVisits >>> 0;
  u32[3] = 0;
  f32[4] = h;
  f32[5] = mass;
  f32[6] = restDensity;
  f32[7] = epsilon;
}

function createImmutableParams(device, usage, words) {
  if (typeof device.createBuffer !== 'function') {
    throw new TypeError('device.createBuffer required');
  }
  const mapped = device.createBuffer({
    label: 'liquid-density-params',
    size: PARAMS_BYTES,
    usage: usage.UNIFORM,
    mappedAtCreation: true,
  });
  try {
    const range = mapped.getMappedRange();
    writeParamsBytes(new Uint8Array(range), ...words);
    mapped.unmap();
    return mapped;
  } catch (error) {
    destroyQuiet(mapped);
    throw error;
  }
}

class LiquidDensityGpu {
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

  get committedPositions() {
    return this._committed;
  }

  _assertLive(op) {
    if (this._dead) throw new Error(`liquid density GPU ${op} after dispose`);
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

  upload(positions, count) {
    this._assertLive('upload');
    assertNonNegInt(count, 'count', this._capacity);
    if (count > this._capacity) {
      throw new RangeError('count exceeds capacity');
    }
    validateUploadPositions(positions, count);
    const bytes = count * VEC4_BYTES;
    if (bytes > 0) {
      this._device.queue.writeBuffer(this._committed, 0, positions.buffer, positions.byteOffset, bytes);
    }
    this._count = count;
    this._revision += 1;
    return { count: this._count, revision: this._revision, committedPositions: this._committed };
  }

  step(params) {
    this._assertLive('step');
    if (!params || typeof params !== 'object') {
      throw new TypeError('step params required');
    }
    const { h, mass, restDensity, epsilon, maxVisits } = params;
    assertFinitePositive(h, 'h');
    assertFinitePositive(mass, 'mass');
    assertFinitePositive(restDensity, 'restDensity');
    assertFinitePositive(epsilon, 'epsilon', true);
    assertPositiveInt(maxVisits, 'maxVisits', 0xffffffff);

    const count = this._count;
    const bucketCount = this._bucketCount;
    const usage = this._usage;
    const device = this._device;
    const queue = device.queue;

    const uniform = createImmutableParams(device, usage, [
      count,
      bucketCount,
      maxVisits,
      h,
      mass,
      restDensity,
      epsilon,
    ]);

    let encoder;
    try {
      encoder = device.createCommandEncoder({ label: 'liquid-density-step' });
      const particleBytes = Math.max(count, 0) * VEC4_BYTES;
      const nextBytes = Math.max(count, 0) * U32_BYTES;
      if (particleBytes > 0) {
        encoder.copyBufferToBuffer(this._committed, 0, this._frozen, 0, particleBytes);
      }

      const bindGroup = device.createBindGroup({
        label: 'liquid-density-bind-group',
        layout: this._bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniform, offset: 0, size: PARAMS_BYTES } },
          {
            binding: 1,
            resource: {
              buffer: this._frozen,
              offset: 0,
              size: Math.max(particleBytes, VEC4_BYTES),
            },
          },
          {
            binding: 2,
            resource: {
              buffer: this._heads,
              offset: 0,
              size: bucketCount * U32_BYTES,
            },
          },
          {
            binding: 3,
            resource: {
              buffer: this._next,
              offset: 0,
              size: Math.max(nextBytes, U32_BYTES),
            },
          },
          {
            binding: 4,
            resource: {
              buffer: this._constraints,
              offset: 0,
              size: Math.max(particleBytes, VEC4_BYTES),
            },
          },
          {
            binding: 5,
            resource: {
              buffer: this._candidates,
              offset: 0,
              size: Math.max(particleBytes, VEC4_BYTES),
            },
          },
          { binding: 6, resource: { buffer: this._status, offset: 0, size: STATUS_BYTES } },
          {
            binding: 7,
            resource: {
              buffer: this._committed,
              offset: 0,
              size: Math.max(particleBytes, VEC4_BYTES),
            },
          },
        ],
      });

      for (let i = 0; i < ENTRY_POINTS.length; i++) {
        const pass = encoder.beginComputePass({ label: `liquid-density-${ENTRY_POINTS[i]}` });
        pass.setPipeline(this._pipelines[i]);
        pass.setBindGroup(0, bindGroup);
        const lanes = i === 0 ? Math.max(bucketCount, 4) : count;
        pass.dispatchWorkgroups(workgroupsFor(lanes), 1, 1);
        pass.end();
      }

      const command = encoder.finish();
      queue.submit([command]);
    } catch (error) {
      destroyQuiet(uniform);
      throw error;
    }

    const submitted = typeof queue.onSubmittedWorkDone === 'function'
      ? queue.onSubmittedWorkDone()
      : Promise.resolve();
    this._retireUniform(uniform, submitted);
    this._revision += 1;

    return {
      status: this._status,
      committedPositions: this._committed,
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
      label: `liquid-density-${entryPoint}`,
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
 * @param {string} source shared liquid-density WGSL, loaded verbatim
 * @param {{capacity:number,bucketCount:number,shaderStageCompute?:number,bufferUsage?:object}} options
 */
export async function createLiquidDensityGpu(device, source, options = {}) {
  if (!device || typeof device !== 'object') {
    throw new TypeError('WebGPU device required');
  }
  if (typeof source !== 'string' || source.length === 0) {
    throw new TypeError('WGSL source string required');
  }
  assertPositiveInt(options.capacity, 'capacity', 8192);
  assertPositiveInt(options.bucketCount, 'bucketCount', 65536);
  if (typeof device.queue?.onSubmittedWorkDone !== 'function') {
    throw new TypeError('queue.onSubmittedWorkDone required for resource retirement');
  }

  const capacity = options.capacity;
  const bucketCount = options.bucketCount;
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
      label: 'liquid-density-bgl',
      entries: [
        { binding: 0, visibility: computeStage, buffer: { type: 'uniform' } },
        { binding: 1, visibility: computeStage, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 3, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 4, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 5, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 6, visibility: computeStage, buffer: { type: 'storage' } },
        { binding: 7, visibility: computeStage, buffer: { type: 'storage' } },
      ],
    });

    const pipelineLayout = device.createPipelineLayout({
      label: 'liquid-density-pll',
      bindGroupLayouts: [bindGroupLayout],
    });

    const module = device.createShaderModule({
      label: 'liquid-density-module',
      code: source,
    });

    const pipelines = await createPipelines(device, pipelineLayout, module);

    const storageCopy = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
    const storageOnly = usage.STORAGE;
    const committed = track(device.createBuffer({
      label: 'liquid-density-committed',
      size: capacity * VEC4_BYTES,
      usage: storageCopy,
    }));
    const frozen = track(device.createBuffer({
      label: 'liquid-density-frozen',
      size: capacity * VEC4_BYTES,
      usage: usage.STORAGE | usage.COPY_DST,
    }));
    const heads = track(device.createBuffer({
      label: 'liquid-density-heads',
      size: bucketCount * U32_BYTES,
      usage: storageOnly,
    }));
    const next = track(device.createBuffer({
      label: 'liquid-density-next',
      size: capacity * U32_BYTES,
      usage: storageOnly,
    }));
    const constraints = track(device.createBuffer({
      label: 'liquid-density-constraints',
      size: capacity * VEC4_BYTES,
      usage: storageOnly,
    }));
    const candidates = track(device.createBuffer({
      label: 'liquid-density-candidates',
      size: capacity * VEC4_BYTES,
      usage: storageOnly,
    }));
    const status = track(device.createBuffer({
      label: 'liquid-density-status',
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
    return new LiquidDensityGpu({
      _device: device,
      _usage: usage,
      _capacity: capacity,
      _bucketCount: bucketCount,
      _bindGroupLayout: bindGroupLayout,
      _pipelines: pipelines,
      _committed: committed,
      _frozen: frozen,
      _heads: heads,
      _next: next,
      _constraints: constraints,
      _candidates: candidates,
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

export const LiquidDensityGpuAbi = Object.freeze({
  ENTRY_POINTS,
  WORKGROUP,
  PARAMS_BYTES,
  STATUS_BYTES,
  MAX_LOCAL_ABS,
  BINDINGS: Object.freeze({
    params: 0,
    frozenPositions: 1,
    heads: 2,
    next: 3,
    constraints: 4,
    candidatePositions: 5,
    status: 6,
    committedPositions: 7,
  }),
});
