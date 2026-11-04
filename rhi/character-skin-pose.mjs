import { packSkinGpuBind, packSkinGpuPose } from '../engine/character/skin-gpu-input.mjs';
import { createCharacterSkinWGSL } from '../shaders/webgpu/character-skin.mjs';

const publications = new WeakMap();

export function readCharacterSkinPose(publication, { device, encoder } = {}) {
  const entry = publications.get(publication);
  if (!entry || !entry.live || entry.device !== device || entry.encoder !== encoder) {
    throw new Error('Invalid, stale or foreign character skin publication');
  }
  return entry.buffers;
}

function copyFloats(values, length, name, float32Only = false) {
  if ((float32Only ? !(values instanceof Float32Array)
    : !(Array.isArray(values) || (ArrayBuffer.isView(values) && !(values instanceof DataView))))
    || values.length !== length) throw new TypeError(`${name} requires ${length} numeric elements`);
  if (typeof SharedArrayBuffer !== 'undefined' && values.buffer instanceof SharedArrayBuffer) {
    throw new TypeError(`${name} cannot use shared storage`);
  }
  const result = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    if (typeof values[i] !== 'number' || !Number.isFinite(values[i])
      || !Number.isFinite(Math.fround(values[i]))) throw new TypeError(`${name} must be finite f32`);
    result[i] = values[i];
  }
  return result;
}

function requireLimit(limits, key, needed) {
  if (!Number.isSafeInteger(limits?.[key]) || limits[key] < needed) {
    throw new RangeError(`Character skin exceeds ${key} (requires ${needed})`);
  }
}

export async function createCharacterSkinPoseOwner(device, { source = createCharacterSkinWGSL({ validateOutput: true }) } = {}) {
  if (!device?.queue || typeof source !== 'string' || !source.trim()) {
    throw new TypeError('WebGPU device and nonempty WGSL source required');
  }
  const limits = device.limits;
  for (const [key, value] of Object.entries({
    maxComputeWorkgroupSizeX: 64, maxComputeInvocationsPerWorkgroup: 64,
    maxStorageBuffersPerShaderStage: 5, maxUniformBuffersPerShaderStage: 1,
    maxBindingsPerBindGroup: 6, maxBindGroups: 1, maxUniformBufferBindingSize: 144,
  })) requireLimit(limits, key, value);
  let pipeline;
  let layout;
  let failure;
  device.pushErrorScope('validation');
  try {
    const module = device.createShaderModule({ label: 'character skin', code: source });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter(message => message.type === 'error');
    if (errors.length) throw new Error(errors.map(message => message.message).join('\n'));
    layout = device.createBindGroupLayout({
      label: 'character skin bindings',
      entries: [
        { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 64 } },
        { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 64 } },
        { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 144 } },
        { binding: 3, visibility: 4, buffer: { type: 'storage', minBindingSize: 12 } },
        { binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 12 } },
        { binding: 5, visibility: 4, buffer: { type: 'storage', minBindingSize: 4 } },
      ],
    });
    pipeline = await device.createComputePipelineAsync({
      label: 'character skin',
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module, entryPoint: 'skinMain' },
    });
  } catch (error) { failure = error; }
  try {
    const error = await device.popErrorScope();
    if (error && !failure) failure = new Error(error.message);
  } catch (error) { failure ??= error; }
  if (failure) throw failure;

  let cache = new WeakMap();
  const resources = new Set();
  const usedEncoders = new WeakSet();
  let active = null;
  let busy = false;
  let closed = false;
  let disposal;

  function invalidate(encoder) {
    if (closed) throw new Error('Character skin owner disposed');
    if (!active || active.encoder !== encoder) throw new Error('No matching live character skin frame');
    active.live = false;
    active = null;
  }

  function validateSizes(n, bones) {
    for (const bytes of [64 * n, 64 * bones, 144, 20 * n, 12 * n]) {
      requireLimit(limits, 'maxBufferSize', bytes);
    }
    for (const bytes of [64 * n, 64 * bones, 20 * n, 12 * n]) {
      requireLimit(limits, 'maxStorageBufferBindingSize', bytes);
    }
    requireLimit(limits, 'maxComputeWorkgroupsPerDimension', Math.ceil(n / 64));
  }

  function createResources(prepared) {
    const created = [];
    try {
      const buffer = (label, size, usage) => {
        const result = device.createBuffer({ label: `character skin ${label}`, size, usage, mappedAtCreation: false });
        created.push(result);
        return result;
      };
      // WebGPU usage bits: COPY_SRC=4, COPY_DST=8, VERTEX=32, UNIFORM=64, STORAGE=128.
      const bind = buffer('bind', prepared.bindBytes.byteLength, 128 | 8);
      const bones = buffer('bones', prepared.boneCount * 64, 128 | 8);
      const uniform = buffer('uniform', 144, 64 | 8);
      const positions = buffer('pose XYZ UV', prepared.vertexCount * 20, 128 | 32 | 8 | 4);
      const normals = buffer('normals', prepared.vertexCount * 12, 128 | 32 | 4);
      const previousPositions = buffer('previous', prepared.vertexCount * 12, 32 | 8);
      const status = buffer('status', 4, 128 | 8 | 4);
      const group = device.createBindGroup({
        label: 'character skin', layout,
        entries: [bind, bones, uniform, positions, normals, status].map((b, binding) => ({
          binding, resource: { buffer: b, offset: 0, size: b.size },
        })),
      });
      const result = { ...prepared, bind, bones, uniform, positions, normals, previousPositions, status, group, created, uploaded: false };
      resources.add(result);
      return result;
    } catch (error) {
      for (const buffer of created) buffer.destroy();
      throw error;
    }
  }

  return Object.freeze({
    encode(encoder, input) {
      if (closed) throw new Error('Character skin owner disposed');
      if (busy) throw new Error('Character skin encode reentry');
      if (!encoder || typeof encoder.beginComputePass !== 'function') throw new TypeError('Command encoder required');
      if (active || usedEncoders.has(encoder)) throw new Error('Character skin frame already encoded or unsubmitted');
      busy = true;
      try {
      const { source: sourceObject, pose, previousPositions } = input ?? {};
      if (!sourceObject || typeof sourceObject !== 'object') throw new TypeError('Stable skin source required');
      let resource = cache.get(sourceObject);
      let prepared = resource;
      if (!prepared) {
        const vertexCount = sourceObject.skinData?.vertexCount;
        const boneCount = sourceObject.boneCount;
        if (!Number.isSafeInteger(vertexCount) || vertexCount < 1 || vertexCount > 1_048_576
          || !Number.isSafeInteger(boneCount) || boneCount < 1 || boneCount > 65_536) {
          throw new RangeError('Invalid character skin source counts');
        }
        validateSizes(vertexCount, boneCount);
        prepared = {
          vertexCount, boneCount,
          bindBytes: packSkinGpuBind(sourceObject.skinData, { boneCount }),
          uvs: copyFloats(sourceObject.uvs, vertexCount * 2, 'uvs'),
        };
      }
      if (pose?.vertexCount !== prepared.vertexCount || pose?.boneMatrices?.length !== prepared.boneCount * 16) {
        throw new RangeError('Pose counts must match source palette and vertices');
      }
      const packed = packSkinGpuPose(pose);
      const previous = copyFloats(previousPositions, prepared.vertexCount * 3, 'previousPositions', true);
      if (closed) throw new Error('Character skin owner disposed during preflight');
      // All caller-owned data is validated and snapshotted before any GPU writes.
      if (!resource) {
        resource = createResources(prepared);
        cache.set(sourceObject, resource);
      }
      usedEncoders.add(encoder);
      active = { encoder, live: false };
      try {
        if (!resource.uploaded) {
          device.queue.writeBuffer(resource.bind, 0, prepared.bindBytes);
          device.queue.writeBuffer(resource.positions, prepared.vertexCount * 12, prepared.uvs);
          resource.uploaded = true;
        }
        device.queue.writeBuffer(resource.bones, 0, packed.bones);
        device.queue.writeBuffer(resource.uniform, 0, packed.uniform);
        device.queue.writeBuffer(resource.previousPositions, 0, previous);
        device.queue.writeBuffer(resource.status, 0, new Uint32Array(1));
        const pass = encoder.beginComputePass({ label: 'character skin' });
        try {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, resource.group);
          pass.dispatchWorkgroups(Math.ceil(prepared.vertexCount / 64));
        } finally { pass.end(); }
      } catch (error) {
        // An encoder with partial commands must be abandoned, never retried.
        throw error;
      }
      const publication = Object.freeze(Object.create(null));
      active = {
        device, encoder, live: true,
        buffers: Object.freeze({
          positions: resource.positions, normals: resource.normals,
          previousPositions: resource.previousPositions, pose: resource.positions,
          status: resource.status,
          vertexCount: prepared.vertexCount,
        }),
      };
      publications.set(publication, active);
      return publication;
      } finally { busy = false; }
    },
    afterSubmit: invalidate,
    abort: invalidate,
    dispose() {
      if (disposal) return disposal;
      closed = true;
      if (active) active.live = false;
      active = null;
      cache = new WeakMap();
      disposal = (async () => {
        try {
          await device.queue.onSubmittedWorkDone();
          for (const resource of resources) for (const buffer of resource.created) buffer.destroy();
          resources.clear();
        } catch (error) {
          // A rejected fence does not prove borrowed consumers have retired.
          disposal = null;
          throw error;
        }
      })();
      return disposal;
    },
  });
}
