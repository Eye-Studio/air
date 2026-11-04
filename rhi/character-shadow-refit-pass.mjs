/**
 * WebGPU RHI owner for opt-in full-mesh character shadow BVH refit.
 * Encoded status must be reduced through the host's frame admission before display.
 */
import { validateCharacterShadowGpuRefitDispatch } from '../engine/character/shadow-gpu-plan.mjs';
import { readCharacterSkinPose } from './character-skin-pose.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const ENTRIES = Object.freeze([
  'shadowRefitReset',
  'shadowRefitTransform',
  'shadowRefitLeaves',
  'shadowRefitReduce',
]);
const WORKGROUP = 128;
const UNIFORM_BYTES = 96;
const publications = new WeakSet();

function fail(reason, Type = Error) {
  throw Type(`character shadow refit ${reason}`);
}

function packUniform(model, shape, phase) {
  const bytes = new ArrayBuffer(UNIFORM_BYTES);
  new Float32Array(bytes, 0, 16).set(model);
  new Uint32Array(bytes, 64, 4).set(shape);
  new Uint32Array(bytes, 80, 4).set(phase);
  return new Uint8Array(bytes);
}

function packPose(positions, uvs, vertexCount) {
  if (!(positions instanceof Float32Array) || positions.length !== vertexCount * 3) {
    fail('positions require vertexCount*3 floats', RangeError);
  }
  if (!(uvs instanceof Float32Array) || uvs.length !== vertexCount * 2) {
    fail('uvs require vertexCount*2 floats', RangeError);
  }
  const pose = new Float32Array(vertexCount * 5);
  pose.set(positions.subarray(0, vertexCount * 3), 0);
  pose.set(uvs.subarray(0, vertexCount * 2), vertexCount * 3);
  return pose;
}

function groupsFor(count, maxDim) {
  if (!Number.isSafeInteger(count) || count < 1) fail('dispatch count', RangeError);
  const groups = Math.ceil(count / WORKGROUP);
  if (groups > maxDim) fail('dispatch exceeds adapter workgroup limit', RangeError);
  return groups;
}

/**
 * @param {GPUDevice} device
 * @param {{ source: string }} options
 */
export async function createCharacterShadowRefitPass(device, { source } = {}) {
  if (!device || typeof device.createBindGroupLayout !== 'function') {
    fail('requires a WebGPU device', TypeError);
  }
  if (typeof source !== 'string' || !source.length || !Number.isFinite(source.length)) {
    fail('requires finite nonempty shader source', TypeError);
  }
  if (typeof device.createComputePipelineAsync !== 'function') {
    fail('requires createComputePipelineAsync', TypeError);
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
  if (!Number.isSafeInteger(maxStorage) || maxStorage < 5
    || !Number.isSafeInteger(maxUniform) || maxUniform < 1
    || !Number.isSafeInteger(maxUniformBytes) || maxUniformBytes < UNIFORM_BYTES
    || !Number.isSafeInteger(maxStorageBytes) || maxStorageBytes < 4
    || !Number.isSafeInteger(maxBufferSize) || maxBufferSize < UNIFORM_BYTES
    || !Number.isSafeInteger(maxDim) || maxDim < 1) {
    fail('adapter limits insufficient for five-storage refit', RangeError);
  }

  const owned = [];
  const released = new Set();
  const destroyOwned = () => {
    const errors = [];
    for (const buffer of owned) {
      if (released.has(buffer)) continue;
      try { buffer.destroy(); released.add(buffer); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'character shadow refit retirement');
  };

  let scopes = 0;
  const pushScope = () => { device.pushErrorScope('validation'); scopes++; };
  const popScope = async () => {
    if (!scopes) return;
    scopes--;
    const error = await device.popErrorScope();
    if (error) fail(`validation: ${error.message ?? error}`);
  };

  let sharedBGL;
  let pipelines;
  try {
    pushScope();
    sharedBGL = device.createBindGroupLayout({
      label: 'character-shadow-refit-shared',
      entries: [
        { binding: 0, visibility: compute, buffer: { type: 'uniform', minBindingSize: UNIFORM_BYTES } },
        { binding: 1, visibility: compute, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: compute, buffer: { type: 'storage' } },
        { binding: 3, visibility: compute, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: compute, buffer: { type: 'storage' } },
        { binding: 5, visibility: compute, buffer: { type: 'storage', minBindingSize: 4 } },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [sharedBGL] });
    const module = device.createShaderModule({ label: 'character-shadow-refit', code: source });
    if (typeof module.getCompilationInfo === 'function') {
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter((message) => message.type === 'error');
      if (errors.length) {
        fail(`WGSL: ${errors.slice(0, 3).map((m) => m.message).join('; ')}`);
      }
    }
    // A failed pipeline must not release its device while sibling compilation runs.
    const results = await Promise.allSettled(ENTRIES.map(async (entryPoint) => device.createComputePipelineAsync({
      label: entryPoint,
      layout: pipelineLayout,
      compute: { module, entryPoint },
    })));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    pipelines = results.map(result => result.value);
    await popScope();
  } catch (error) {
    while (scopes) {
      scopes--;
      try { await device.popErrorScope(); } catch { /* retain original */ }
    }
    throw error;
  }

  const planCaches = new WeakMap();
  const outputOwners = new WeakMap();
  const encodedEncoders = new WeakSet();
  const records = new WeakMap();
  let inFlight = null;
  let busy = false;
  let closing = false;
  let lost = false;
  let disposal = null;
  if (device.lost) Promise.resolve(device.lost).then(() => { lost = true; }, () => {});

  function alloc(label, size, flags) {
    if (!Number.isSafeInteger(size) || size < 1 || size > maxBufferSize
      || ((flags & usage.STORAGE) && size > maxStorageBytes)
      || ((flags & usage.UNIFORM) && size > maxUniformBytes)) {
      fail(`allocation ${label} exceeds adapter/buffer limits`, RangeError);
    }
    const buffer = device.createBuffer({ label, size, usage: flags });
    owned.push(buffer);
    return buffer;
  }

  function bindGroup(uniform, pose, transformed, metadata, output, status) {
    return device.createBindGroup({
      layout: sharedBGL,
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: { buffer: pose } },
        { binding: 2, resource: { buffer: transformed } },
        { binding: 3, resource: { buffer: metadata } },
        { binding: 4, resource: { buffer: output } },
        { binding: 5, resource: { buffer: status } },
      ],
    });
  }

  function resourcesFor(plan, outputBuffer, outputBaseFloats, externalPose = null) {
    let byOutput = planCaches.get(plan);
    if (!byOutput) {
      byOutput = new WeakMap();
      planCaches.set(plan, byOutput);
    }
    let byBase = byOutput.get(outputBuffer);
    if (!byBase) {
      byBase = new Map();
      byOutput.set(outputBuffer, byBase);
    }
    let byPose = byBase.get(outputBaseFloats);
    if (!byPose) { byPose = new Map(); byBase.set(outputBaseFloats, byPose); }
    let resources = byPose.get(externalPose);
    if (resources) return resources;

    const poseBytes = plan.vertexCount * 5 * 4;
    const transformedBytes = plan.vertexCount * 16;
    const metadata = plan.metadata;
    const topology = plan.topology;
    const metadataBytes = metadata.byteLength;
    if (metadataBytes < 4 || topology.byteLength !== plan.nodeCount * 8 * 4) {
      fail('plan metadata/topology shape', RangeError);
    }

    const pose = externalPose ?? alloc('character-shadow-refit-pose', poseBytes, usage.STORAGE | usage.COPY_DST);
    const transformed = alloc('character-shadow-refit-transformed', transformedBytes, usage.STORAGE | usage.COPY_DST);
    const metadataBuffer = alloc('character-shadow-refit-metadata', metadataBytes, usage.STORAGE | usage.COPY_DST);
    const status = alloc('character-shadow-refit-status', 4, usage.STORAGE | usage.COPY_DST | usage.COPY_SRC);
    const bodyUniform = alloc('character-shadow-refit-body-uniform', UNIFORM_BYTES, usage.UNIFORM | usage.COPY_DST);
    const levelUniforms = plan.levels.map((_, i) => alloc(
      `character-shadow-refit-level-uniform-${i}`,
      UNIFORM_BYTES,
      usage.UNIFORM | usage.COPY_DST,
    ));

    device.queue.writeBuffer(metadataBuffer, 0, metadata);

    const bodyGroup = bindGroup(bodyUniform, pose, transformed, metadataBuffer, outputBuffer, status);
    const levelGroups = levelUniforms.map((uniform) => bindGroup(
      uniform, pose, transformed, metadataBuffer, outputBuffer, status,
    ));

    resources = {
      pose,
      transformed,
      metadataBuffer,
      status,
      bodyUniform,
      levelUniforms,
      bodyGroup,
      levelGroups,
      topology,
    };
    byPose.set(externalPose, resources);
    return resources;
  }

  function encode(encoder, input = {}) {
    if (closing || lost) fail('disposed');
    if (busy) fail('reentry');
    if (encodedEncoders.has(encoder)) fail('duplicate encoder');
    if (inFlight) fail('previous encoder has not been submitted');
    busy = true;
    try {
    if (!encoder || typeof encoder.beginComputePass !== 'function') fail('encoder', TypeError);
    const { plan, positions, uvs, model, outputBuffer, outputBaseFloats, outputFloatCapacity } = input;
    const external = input.gpuSkinPublication
      ? readCharacterSkinPose(input.gpuSkinPublication, { device, encoder }) : null;
    if (external && (external.vertexCount !== plan?.vertexCount
      || external.pose.size !== plan.vertexCount * 20)) fail('external pose topology mismatch', RangeError);

    if (!outputBuffer || !Number.isSafeInteger(outputBuffer.size) || outputBuffer.size % 4 !== 0) {
      fail('outputBuffer.size required', RangeError);
    }
    if (!(outputBuffer.usage & usage.STORAGE) || !(outputBuffer.usage & usage.COPY_DST)) {
      fail('outputBuffer requires STORAGE|COPY_DST', RangeError);
    }
    const actualCapacity = outputBuffer.size / 4;
    if (!Number.isSafeInteger(actualCapacity) || actualCapacity > maxStorageBytes / 4
      || outputBuffer.size > maxBufferSize) {
      fail('outputBuffer exceeds adapter/buffer limits', RangeError);
    }
    if (outputFloatCapacity !== actualCapacity) {
      fail('outputFloatCapacity must match outputBuffer.size/4', RangeError);
    }

    const pose = packPose(positions, uvs, plan?.vertexCount ?? 0);
    const modelSnapshot = model instanceof Float32Array ? new Float32Array(model) : null;
    validateCharacterShadowGpuRefitDispatch(plan, {
      pose,
      model: modelSnapshot,
      outputBaseFloats,
      outputFloatCapacity: actualCapacity,
    });
    for (const size of [pose.byteLength, plan.vertexCount * 16, (plan.triCount * 5 - 1) * 4]) {
      if (size > maxBufferSize || size > maxStorageBytes) fail('storage allocation exceeds adapter limits', RangeError);
    }

    const shape = [plan.vertexCount, plan.triCount, plan.nodeCount, outputBaseFloats];
    const bodyBytes = packUniform(modelSnapshot, shape, [0, 0, 0, 0]);
    const levelBytes = plan.levels.map((level) => packUniform(
      modelSnapshot,
      shape,
      [level.offset, level.count, 0, 0],
    ));
    groupsFor(plan.vertexCount, maxDim);
    groupsFor(plan.triCount, maxDim);
    for (const level of plan.levels) groupsFor(level.count, maxDim);

      encodedEncoders.add(encoder);
      inFlight = encoder;
      const resources = resourcesFor(plan, outputBuffer, outputBaseFloats, external?.pose ?? null);
      let owners = outputOwners.get(outputBuffer);
      if (!owners) { owners = new Map(); outputOwners.set(outputBuffer, owners); }
      const end = outputBaseFloats + plan.triangleOffset + plan.triCount * 16;
      if (owners.get(outputBaseFloats)?.resources !== resources) {
        device.queue.writeBuffer(outputBuffer, outputBaseFloats * 4, resources.topology);
      }
      // Any overlapping packet write invalidates the previous topology owner.
      for (const [base, owner] of owners) {
        if (base < end && outputBaseFloats < owner.end) owners.delete(base);
      }
      owners.set(outputBaseFloats, { resources, end });
      // CPU preflight remains until contact/fallback ownership moves off the CPU.
      if (!external) device.queue.writeBuffer(resources.pose, 0, pose);
      device.queue.writeBuffer(resources.bodyUniform, 0, bodyBytes);
      for (let i = 0; i < resources.levelUniforms.length; i++) {
        device.queue.writeBuffer(resources.levelUniforms[i], 0, levelBytes[i]);
      }

      const pass = encoder.beginComputePass({ label: 'character-shadow-refit' });
      try {
        pass.setPipeline(pipelines[0]);
        pass.setBindGroup(0, resources.bodyGroup);
        pass.dispatchWorkgroups(1, 1, 1);

        pass.setPipeline(pipelines[1]);
        pass.setBindGroup(0, resources.bodyGroup);
        pass.dispatchWorkgroups(groupsFor(plan.vertexCount, maxDim), 1, 1);

        pass.setPipeline(pipelines[2]);
        pass.setBindGroup(0, resources.bodyGroup);
        pass.dispatchWorkgroups(groupsFor(plan.triCount, maxDim), 1, 1);

        pass.setPipeline(pipelines[3]);
        for (let i = 0; i < plan.levels.length; i++) {
          pass.setBindGroup(0, resources.levelGroups[i]);
          pass.dispatchWorkgroups(groupsFor(plan.levels[i].count, maxDim), 1, 1);
        }
      } finally {
        pass.end();
      }

      const publication = Object.freeze(Object.create(null));
      publications.add(publication);
      records.set(publication, { encoder, status: resources.status, reduced: false });
      return publication;
    } catch (error) {
      // Retain cached/owned buffers; they may already be referenced by prior submits.
      if (inFlight === encoder) closing = true;
      throw error;
    } finally {
      busy = false;
    }
  }

  function reduceStatus(encoder, publication, admission) {
    if (closing || busy) fail('closed or reentrant status publication');
    const record = records.get(publication);
    if (!record || record.encoder !== encoder || inFlight !== encoder || record.reduced) {
      fail('foreign, stale or repeated status publication');
    }
    busy = true;
    try {
      const reduce = admission?.reduceBuffer;
      if (typeof reduce !== 'function') fail('scalar frame admission required', TypeError);
      reduce.call(admission, encoder, record.status);
      record.reduced = true;
    } catch (error) {
      closing = true;
      throw error;
    } finally { busy = false; }
  }

  function observeStatus(encoder, publication, monitor) {
    const record = records.get(publication);
    if (closing || busy || !record || record.encoder !== encoder || inFlight !== encoder) {
      fail('foreign, stale or closed status observation');
    }
    return monitor.encode(encoder, record.status);
  }

  // The owning RHI calls this only immediately after queue.submit on this device.
  function afterSubmit(encoder) {
    if (busy || closing || inFlight !== encoder) fail('submission owner mismatch');
    inFlight = null;
  }

  function abort(encoder) {
    if (busy || inFlight !== encoder) fail('abort owner mismatch');
    inFlight = null; closing = true;
  }

  function invalidateOutput(outputBuffer) {
    if (closing || busy || inFlight) fail('output invalidation requires submitted idle owner');
    outputOwners.delete(outputBuffer);
  }

  function dispose() {
    if (busy) fail('reentry');
    if (inFlight) fail('outstanding encoder must submit or abort before disposal');
    closing = true;
    if (!disposal) {
      const attempt = Promise.resolve()
        .then(() => (lost ? undefined : device.queue.onSubmittedWorkDone()))
        .then(destroyOwned);
      disposal = attempt;
      attempt.catch(() => { if (disposal === attempt) disposal = null; });
    }
    return disposal;
  }

  return Object.freeze({
    sharedBGL,
    encode,
    reduceStatus,
    observeStatus,
    afterSubmit,
    abort,
    invalidateOutput,
    dispose,
    get pipelines() { return pipelines.slice(); },
  });
}

export function isCharacterShadowRefitPublication(value) {
  return publications.has(value);
}
