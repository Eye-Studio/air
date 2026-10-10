/**
 * Optional reusable WebGPU character pose producer: skin -> support on one encoder.
 * Slot pin/release is lifetime support only; not frame admission or PRESENTED history.
 */
import {
  CHARACTER_GPU_SKIN_FRAME_BYTES,
  CHARACTER_GPU_SKIN_POSED_STRIDE_BYTES,
  CHARACTER_GPU_SKIN_POSED_STRIDE_FLOATS,
  CHARACTER_GPU_SKIN_STATIC_STRIDE_BYTES,
  CHARACTER_GPU_SKIN_WORKGROUP_SIZE,
  isOwnedCharacterGpuSkinFrame,
  isOwnedCharacterGpuSkinStatic,
  validateCharacterGpuSkinDispatch,
} from '../engine/character/gpu-skinning-packet.mjs';
import {
  CHARACTER_GPU_SUPPORT_UNIFORM_BYTES,
  characterGpuSupportGroupCount,
  isOwnedCharacterGpuSupportUniform,
  validateCharacterGpuSupportDispatch,
} from '../engine/character/gpu-support-packet.mjs';
import { createGpuBufferRetirementOwner } from './gpu-buffer-retirement.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const publications = new WeakSet();
const consumerRecords = new WeakMap();
const MAX_POSE_EPOCH = 0xffffff;

function fail(reason, Type = Error) {
  throw Type(`character pose pass ${reason}`);
}

function requireSource(value, label) {
  if (typeof value !== 'string' || !value.length || !Number.isFinite(value.length)) {
    fail(`requires finite nonempty ${label}`, TypeError);
  }
  return value;
}

function snapshotBytes(view) {
  if (view instanceof ArrayBuffer) return new Uint8Array(view).slice();
  if (ArrayBuffer.isView(view)) {
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
  }
  fail('upload requires ArrayBuffer view', TypeError);
}

function groupsFor(count, workgroup, maxDim) {
  if (!Number.isSafeInteger(count) || count < 1) fail('dispatch count', RangeError);
  const groups = Math.ceil(count / workgroup);
  if (!Number.isSafeInteger(groups) || groups < 1 || groups > maxDim) {
    fail('dispatch exceeds adapter workgroup limit', RangeError);
  }
  return groups;
}

/**
 * @param {GPUDevice} device
 * @param {{ skinningSource: string, supportSource: string, maxSlots?: number, maxStaticPackets?: number }} options
 */
export async function createCharacterPosePass(device, {
  skinningSource,
  supportSource,
  maxSlots = 3,
  maxStaticPackets = 8,
} = {}) {
  if (!device || typeof device.createBindGroupLayout !== 'function') {
    fail('requires a WebGPU device', TypeError);
  }
  if (typeof device.createComputePipelineAsync !== 'function') {
    fail('requires createComputePipelineAsync', TypeError);
  }
  requireSource(skinningSource, 'skinningSource');
  requireSource(supportSource, 'supportSource');
  if (!Number.isSafeInteger(maxSlots) || maxSlots < 1 || maxSlots > 16) {
    fail('maxSlots must be a safe integer in 1..16', RangeError);
  }
  if (!Number.isSafeInteger(maxStaticPackets) || maxStaticPackets < 1 || maxStaticPackets > 256) {
    fail('maxStaticPackets must be a safe integer in 1..256', RangeError);
  }

  const usage = Object.freeze({ ...(globalThis.GPUBufferUsage ?? USAGE) });
  const compute = globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const raw = device.limits ?? {};
  const maxStorage = raw.maxStorageBuffersPerShaderStage ?? 8;
  const maxUniform = raw.maxUniformBuffersPerShaderStage ?? 12;
  const maxUniformBytes = raw.maxUniformBufferBindingSize ?? 65536;
  const maxStorageBytes = raw.maxStorageBufferBindingSize ?? 134217728;
  const maxBufferSize = raw.maxBufferSize ?? 268435456;
  const maxDim = raw.maxComputeWorkgroupsPerDimension ?? 65535;
  if (!Number.isSafeInteger(maxStorage) || maxStorage < 4
    || !Number.isSafeInteger(maxUniform) || maxUniform < 1
    || !Number.isSafeInteger(maxUniformBytes) || maxUniformBytes < CHARACTER_GPU_SKIN_FRAME_BYTES
    || !Number.isSafeInteger(maxStorageBytes) || maxStorageBytes < CHARACTER_GPU_SKIN_STATIC_STRIDE_BYTES
    || !Number.isSafeInteger(maxBufferSize) || maxBufferSize < CHARACTER_GPU_SKIN_FRAME_BYTES
    || !Number.isSafeInteger(maxDim) || maxDim < 1) {
    fail('adapter limits insufficient for pose pass', RangeError);
  }

  const retirement = createGpuBufferRetirementOwner(device);

  let scopes = 0;
  const pushScope = () => { device.pushErrorScope('validation'); scopes++; };
  const popScope = async () => {
    if (!scopes) return;
    scopes--;
    const error = await device.popErrorScope();
    if (error) fail(`validation: ${error.message ?? error}`);
  };
  const drainScopes = async () => {
    while (scopes) {
      scopes--;
      try { await device.popErrorScope(); } catch { /* retain original */ }
    }
  };

  let skinBGL;
  let supportBGL;
  let skinPipeline;
  let supportPartialPipeline;
  let supportFinalizePipeline;
  try {
    pushScope();
    skinBGL = device.createBindGroupLayout({
      label: 'character-pose-skin',
      entries: [
        { binding: 0, visibility: compute, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: compute, buffer: { type: 'read-only-storage' } },
        {
          binding: 2,
          visibility: compute,
          buffer: { type: 'uniform', minBindingSize: CHARACTER_GPU_SKIN_FRAME_BYTES },
        },
        { binding: 3, visibility: compute, buffer: { type: 'storage' } },
      ],
    });
    supportBGL = device.createBindGroupLayout({
      label: 'character-pose-support',
      entries: [
        { binding: 0, visibility: compute, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: compute, buffer: { type: 'read-only-storage' } },
        {
          binding: 2,
          visibility: compute,
          buffer: { type: 'uniform', minBindingSize: CHARACTER_GPU_SUPPORT_UNIFORM_BYTES },
        },
        { binding: 3, visibility: compute, buffer: { type: 'storage' } },
      ],
    });
    const skinLayout = device.createPipelineLayout({
      label: 'character-pose-skin-layout',
      bindGroupLayouts: [skinBGL],
    });
    const supportLayout = device.createPipelineLayout({
      label: 'character-pose-support-layout',
      bindGroupLayouts: [supportBGL],
    });
    const skinModule = device.createShaderModule({
      label: 'character-pose-skinning',
      code: skinningSource,
    });
    const supportModule = device.createShaderModule({
      label: 'character-pose-support',
      code: supportSource,
    });
    for (const module of [skinModule, supportModule]) {
      if (typeof module.getCompilationInfo === 'function') {
        const info = await module.getCompilationInfo();
        const errors = (info?.messages ?? []).filter((message) => message.type === 'error');
        if (errors.length) {
          fail(`WGSL: ${errors.slice(0, 3).map((m) => m.message).join('; ')}`);
        }
      }
    }
    [skinPipeline, supportPartialPipeline, supportFinalizePipeline] = await Promise.all([
      device.createComputePipelineAsync({
        label: 'characterSkin',
        layout: skinLayout,
        compute: { module: skinModule, entryPoint: 'characterSkin' },
      }),
      device.createComputePipelineAsync({
        label: 'characterSupportPartial',
        layout: supportLayout,
        compute: { module: supportModule, entryPoint: 'characterSupportPartial' },
      }),
      device.createComputePipelineAsync({
        label: 'characterSupportFinalize',
        layout: supportLayout,
        compute: { module: supportModule, entryPoint: 'characterSupportFinalize' },
      }),
    ]);
    await popScope();
  } catch (error) {
    await drainScopes();
    if (retirement.ownedBufferCount) {
      try { await retirement.dispose(); } catch { /* retain original */ }
    }
    throw error;
  }

  const staticCache = new WeakMap();
  let residentStaticPackets = 0;
  const slots = Array.from({ length: maxSlots }, (_, index) => ({
    index,
    state: 'free',
    vertexCapacity: 0,
    boneCapacity: 0,
    poseBuffer: null,
    supportBuffer: null,
    boneBuffer: null,
    frameUniform: null,
    supportUniform: null,
    skinGroup: null,
    supportGroup: null,
    staticBuffer: null,
    publication: null,
  }));
  const records = new WeakMap();
  const encodedEncoders = new WeakSet();
  let inFlight = null;
  let inFlightSlot = null;
  let busy = false;
  let closing = false;
  let lost = false;
  let disposal = null;
  let poseEpoch = 0;
  if (device.lost) Promise.resolve(device.lost).then(() => {
    lost = true;
    invalidateAll();
  }, () => {});

  function alloc(label, size, flags) {
    if (!Number.isSafeInteger(size) || size < 1 || size > maxBufferSize
      || ((flags & usage.STORAGE) && size > maxStorageBytes)
      || ((flags & usage.UNIFORM) && size > maxUniformBytes)) {
      fail(`allocation ${label} exceeds adapter/buffer limits`, RangeError);
    }
    const buffer = device.createBuffer({ label, size, usage: flags });
    return retirement.register(buffer);
  }

  function ensureStatic(staticPacket) {
    let entry = staticCache.get(staticPacket);
    if (entry && retirement.isLive(entry.buffer) && entry.revision === staticPacket.revision
      && entry.buffer.size >= staticPacket.byteLength) {
      return entry.buffer;
    }
    const buffer = alloc(
      'character-pose-static',
      staticPacket.byteLength,
      usage.STORAGE | usage.COPY_DST,
    );
    const bytes = snapshotBytes(staticPacket.storage);
    device.queue.writeBuffer(buffer, 0, bytes);
    entry = { buffer, revision: staticPacket.revision };
    staticCache.set(staticPacket, entry);
    residentStaticPackets++;
    return buffer;
  }

  function ensureSlotResources(slot, staticBuffer, vertexCapacity, boneCapacity, supportByteLength) {
    const retainedVertices = Math.max(slot.vertexCapacity, vertexCapacity);
    const retainedBones = Math.max(slot.boneCapacity, boneCapacity);
    const poseBytes = retainedVertices * CHARACTER_GPU_SKIN_POSED_STRIDE_BYTES;
    const boneBytes = retainedBones * 64;
    const retainedSupportBytes = Math.max(slot.supportBuffer?.size ?? 0, supportByteLength);
    const needGrow = !slot.poseBuffer
      || slot.vertexCapacity < vertexCapacity
      || slot.boneCapacity < boneCapacity
      || slot.supportBuffer.size < supportByteLength
      || slot.boneBuffer.size < boneBytes;

    if (needGrow) {
      const oldBuffers = [slot.poseBuffer, slot.supportBuffer, slot.boneBuffer,
        slot.frameUniform, slot.supportUniform].filter(Boolean);
      if (oldBuffers.length) retirement.assertCanRetire();
      const outFlags = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
      const poseBuffer = alloc(`character-pose-posed-${slot.index}`, poseBytes, outFlags);
      const supportBuffer = alloc(
        `character-pose-support-${slot.index}`,
        retainedSupportBytes,
        outFlags,
      );
      const boneBuffer = alloc(
        `character-pose-bones-${slot.index}`,
        boneBytes,
        usage.STORAGE | usage.COPY_DST,
      );
      const frameUniform = alloc(
        `character-pose-frame-uniform-${slot.index}`,
        CHARACTER_GPU_SKIN_FRAME_BYTES,
        usage.UNIFORM | usage.COPY_DST,
      );
      const supportUniform = alloc(
        `character-pose-support-uniform-${slot.index}`,
        CHARACTER_GPU_SUPPORT_UNIFORM_BYTES,
        usage.UNIFORM | usage.COPY_DST,
      );
      // Publish a coherent set only after every allocation succeeds. Failed
      // allocations remain owned for fail-closed disposal, never mixed into a slot.
      Object.assign(slot, { poseBuffer, supportBuffer, boneBuffer, frameUniform, supportUniform });
      slot.vertexCapacity = retainedVertices;
      slot.boneCapacity = retainedBones;
      slot.skinGroup = null;
      slot.supportGroup = null;
      // The free slot has no future publication consumers; fence queued old reads.
      if (oldBuffers.length) retirement.retire(oldBuffers);
    }

    if (!slot.skinGroup || slot.staticBuffer !== staticBuffer) {
      slot.skinGroup = device.createBindGroup({
        label: `character-pose-skin-group-${slot.index}`,
        layout: skinBGL,
        entries: [
          { binding: 0, resource: { buffer: staticBuffer } },
          { binding: 1, resource: { buffer: slot.boneBuffer } },
          { binding: 2, resource: { buffer: slot.frameUniform } },
          { binding: 3, resource: { buffer: slot.poseBuffer } },
        ],
      });
      slot.staticBuffer = staticBuffer;
    }
    if (!slot.supportGroup) {
      slot.supportGroup = device.createBindGroup({
        label: `character-pose-support-group-${slot.index}`,
        layout: supportBGL,
        entries: [
          { binding: 0, resource: { buffer: slot.poseBuffer } },
          { binding: 1, resource: { buffer: slot.boneBuffer } },
          { binding: 2, resource: { buffer: slot.supportUniform } },
          { binding: 3, resource: { buffer: slot.supportBuffer } },
        ],
      });
    }
  }

  function acquireSlot() {
    const slot = slots.find((entry) => entry.state === 'free');
    if (!slot) fail('no free reusable pose slot', RangeError);
    return slot;
  }

  function invalidateSlot(slot, publication) {
    if (publication) {
      publications.delete(publication);
      consumerRecords.delete(publication);
      const record = records.get(publication);
      if (record) record.invalid = true;
    }
    slot.state = 'free';
    slot.publication = null;
  }

  function invalidateAll() {
    for (const slot of slots) invalidateSlot(slot, slot.publication);
    inFlight = null;
    inFlightSlot = null;
  }

  function encode(encoder, input = {}) {
    if (retirement.failure) throw retirement.failure;
    if (closing || lost) fail('disposed');
    if (busy) fail('reentry');
    if (!encoder || typeof encoder.beginComputePass !== 'function') fail('encoder', TypeError);
    if (encodedEncoders.has(encoder)) fail('duplicate encoder');
    if (inFlight) fail('previous encoder has not been submitted');

    busy = true;
    let slot = null;
    let publication = null;
    try {
      const { staticPacket, framePacket, supportPacket } = input;
      if (!isOwnedCharacterGpuSkinStatic(staticPacket)) {
        fail('owned static packet required', TypeError);
      }
      if (!isOwnedCharacterGpuSkinFrame(framePacket)) {
        fail('owned frame packet required', TypeError);
      }
      if (!isOwnedCharacterGpuSupportUniform(supportPacket)) {
        fail('owned support packet required', TypeError);
      }
      if (framePacket.revision !== supportPacket.revision) {
        fail('frame and support revision must match', RangeError);
      }
      if (staticPacket.vertexCount !== framePacket.vertexCount
        || staticPacket.vertexCapacity !== framePacket.vertexCapacity
        || staticPacket.boneCapacity !== framePacket.boneCapacity
        || supportPacket.vertexCount !== framePacket.vertexCount
        || supportPacket.vertexCapacity !== framePacket.vertexCapacity) {
        fail('packet capacities disagree', RangeError);
      }

      const poseFloatCapacity = framePacket.vertexCapacity * CHARACTER_GPU_SKIN_POSED_STRIDE_FLOATS;
      validateCharacterGpuSkinDispatch(staticPacket, framePacket, poseFloatCapacity);
      validateCharacterGpuSupportDispatch(
        supportPacket,
        poseFloatCapacity,
        supportPacket.outputFloatCount,
      );

      const poseBytes = framePacket.vertexCapacity * CHARACTER_GPU_SKIN_POSED_STRIDE_BYTES;
      const boneBytes = framePacket.boneCapacity * 64;
      const supportBytes = supportPacket.outputByteLength;
      const maxSupportBytes = (characterGpuSupportGroupCount(framePacket.vertexCapacity)
        + 6) * 16;
      for (const size of [staticPacket.byteLength, poseBytes, boneBytes,
        Math.max(supportBytes, maxSupportBytes)]) {
        if (size > maxBufferSize || size > maxStorageBytes) {
          fail('storage allocation exceeds adapter limits', RangeError);
        }
      }
      if (CHARACTER_GPU_SKIN_FRAME_BYTES > maxUniformBytes
        || CHARACTER_GPU_SUPPORT_UNIFORM_BYTES > maxUniformBytes
        || CHARACTER_GPU_SKIN_FRAME_BYTES > maxBufferSize
        || CHARACTER_GPU_SUPPORT_UNIFORM_BYTES > maxBufferSize) {
        fail('uniform allocation exceeds adapter limits', RangeError);
      }

      const skinGroups = groupsFor(
        framePacket.vertexCount,
        CHARACTER_GPU_SKIN_WORKGROUP_SIZE,
        maxDim,
      );
      if (!Number.isSafeInteger(supportPacket.groupCount)
        || supportPacket.groupCount < 1
        || supportPacket.groupCount > maxDim) {
        fail('dispatch exceeds adapter workgroup limit', RangeError);
      }
      const supportGroups = supportPacket.groupCount;
      if (!staticCache.has(staticPacket) && residentStaticPackets >= maxStaticPackets) {
        fail('static residency exhausted; retire unused static packet before encoding', RangeError);
      }

      const bones = snapshotBytes(framePacket.boneMatrices);
      const frameBytes = snapshotBytes(framePacket.params);
      const supportBytesHost = snapshotBytes(supportPacket.params);

      slot = acquireSlot();
      if (poseEpoch === MAX_POSE_EPOCH) fail('pose epoch exhausted; retire pass and reset history');
      const currentEpoch = ++poseEpoch;
      // Private frame ownership metadata, not an actor/world coordinate.
      new Float32Array(frameBytes.buffer)[37] = currentEpoch;
      new Uint32Array(supportBytesHost.buffer)[25] = currentEpoch;
      encodedEncoders.add(encoder);
      inFlight = encoder;
      inFlightSlot = slot;
      slot.state = 'encoded';

      const staticBuffer = ensureStatic(staticPacket);
      ensureSlotResources(
        slot,
        staticBuffer,
        framePacket.vertexCapacity,
        framePacket.boneCapacity,
        Math.max(supportBytes, maxSupportBytes),
      );

      device.queue.writeBuffer(slot.boneBuffer, 0, bones);
      device.queue.writeBuffer(slot.frameUniform, 0, frameBytes);
      device.queue.writeBuffer(slot.supportUniform, 0, supportBytesHost);
      const modelByteOffset = supportPacket.groupCount * 16;
      // If any final pass is omitted/invalid, admission remains failed even on reuse.
      device.queue.writeBuffer(slot.supportBuffer, modelByteOffset + 88,
        new Float32Array([currentEpoch, 1]));

      const skinPass = encoder.beginComputePass({ label: 'character-skin' });
      try {
        skinPass.setPipeline(skinPipeline);
        skinPass.setBindGroup(0, slot.skinGroup);
        skinPass.dispatchWorkgroups(skinGroups, 1, 1);
      } finally {
        skinPass.end();
      }

      const partialPass = encoder.beginComputePass({ label: 'character-support-partial' });
      try {
        partialPass.setPipeline(supportPartialPipeline);
        partialPass.setBindGroup(0, slot.supportGroup);
        partialPass.dispatchWorkgroups(supportGroups, 1, 1);
      } finally {
        partialPass.end();
      }

      const finalizePass = encoder.beginComputePass({ label: 'character-support-finalize' });
      try {
        finalizePass.setPipeline(supportFinalizePipeline);
        finalizePass.setBindGroup(0, slot.supportGroup);
        finalizePass.dispatchWorkgroups(1, 1, 1);
      } finally {
        finalizePass.end();
      }

      publication = Object.freeze(Object.assign(Object.create(null), {
        poseBuffer: slot.poseBuffer,
        supportBuffer: slot.supportBuffer,
        modelByteOffset,
        headlampByteOffset: modelByteOffset + 64,
        statusByteOffset: modelByteOffset + 92,
        revision: framePacket.revision,
        poseEpoch: currentEpoch,
        counts: Object.freeze({
          vertexCount: framePacket.vertexCount,
          vertexCapacity: framePacket.vertexCapacity,
          boneCount: framePacket.boneCount,
          boneCapacity: framePacket.boneCapacity,
          groupCount: supportPacket.groupCount,
          headlampIndex: supportPacket.headlampIndex,
        }),
      }));
      publications.add(publication);
      const record = {
        encoder,
        device,
        slot,
        state: 'encoded',
        released: false,
        invalid: false,
      };
      records.set(publication, record);
      consumerRecords.set(publication, record);
      slot.publication = publication;
      return publication;
    } catch (error) {
      if (slot) invalidateSlot(slot, publication);
      if (inFlight === encoder) {
        inFlight = null;
        inFlightSlot = null;
        closing = true;
      }
      throw error;
    } finally {
      busy = false;
    }
  }

  function afterSubmit(encoder) {
    if (busy || closing || lost) fail('disposed or busy');
    if (inFlight !== encoder || !inFlightSlot) fail('submission owner mismatch');
    const publication = inFlightSlot.publication;
    const record = publication ? records.get(publication) : null;
    if (!record || record.invalid || record.state !== 'encoded') {
      fail('submission owner mismatch');
    }
    record.state = 'submitted';
    inFlightSlot.state = 'submitted';
    inFlight = null;
    inFlightSlot = null;
  }

  function abort(encoder) {
    if (busy) fail('reentry');
    if (closing || lost) fail('disposed');
    if (inFlight !== encoder || !inFlightSlot) fail('abort owner mismatch');
    const slot = inFlightSlot;
    const publication = slot.publication;
    invalidateSlot(slot, publication);
    inFlight = null;
    inFlightSlot = null;
  }

  function release(publication) {
    if (busy) fail('reentry');
    if (closing || lost) fail('disposed');
    const record = records.get(publication);
    if (!record || record.invalid || !publications.has(publication)) {
      fail('stale publication');
    }
    if (record.released) fail('double release');
    if (record.state !== 'submitted') fail('release requires afterSubmit');
    record.released = true;
    record.invalid = true;
    publications.delete(publication);
    consumerRecords.delete(publication);
    const { slot } = record;
    if (slot.publication === publication) {
      slot.publication = null;
      slot.state = 'free';
    }
  }

  function dispose() {
    if (busy) fail('reentry');
    if (inFlight) fail('encoded-unsubmitted frame must abort or afterSubmit before disposal');
    closing = true;
    invalidateAll();
    if (!disposal) {
      const attempt = retirement.dispose();
      disposal = attempt;
      attempt.then(() => { residentStaticPackets = 0; }, () => {});
      attempt.catch(() => { if (disposal === attempt) disposal = null; });
    }
    return disposal;
  }

  function retireStatic(staticPacket) {
    if (busy || inFlight) fail('static retirement requires no unsubmitted encoder');
    if (closing || lost) fail('disposed');
    if (!isOwnedCharacterGpuSkinStatic(staticPacket)) fail('owned static packet required');
    const entry = staticCache.get(staticPacket);
    if (!entry || !retirement.isLive(entry.buffer)) fail('static packet not resident');
    retirement.assertCanRetire();
    staticCache.delete(staticPacket);
    residentStaticPackets--;
    for (const slot of slots) {
      if (slot.staticBuffer === entry.buffer) {
        slot.staticBuffer = null; slot.skinGroup = null;
      }
    }
    return retirement.retire([entry.buffer]);
  }

  return Object.freeze({
    skinBGL,
    supportBGL,
    encode,
    afterSubmit,
    abort,
    release,
    retireStatic,
    dispose,
    get resourceState() {
      return Object.freeze({ owned:retirement.ownedBufferCount, live:retirement.liveBufferCount,
        staticResident:residentStaticPackets,
        pending:retirement.pendingBatchCount, failure:retirement.failure });
    },
    get pipelines() {
      return [skinPipeline, supportPartialPipeline, supportFinalizePipeline];
    },
    get maxSlots() { return maxSlots; },
  });
}

export function isCharacterPosePublication(value) {
  return publications.has(value);
}

// Current consumers must share the producer encoder; prior poses must be pinned
// submitted publications. Neither test establishes GPU success/PRESENTED history.
export function assertCharacterPoseConsumer(publication, device, encoder, { previous = false } = {}) {
  const record = consumerRecords.get(publication);
  if (!publications.has(publication) || !record || record.invalid || record.released) {
    fail('stale consumer publication');
  }
  if (record.device !== device) fail('consumer device mismatch');
  if (previous ? record.state !== 'submitted' :
      (record.state !== 'encoded' || record.encoder !== encoder)) {
    fail('consumer encoder/state mismatch');
  }
}
