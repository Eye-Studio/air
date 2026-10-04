import { packLiquidIsoSettings } from '../engine/water/iso-settings.mjs';
import { createGpuBufferRetirement } from './gpu-buffer-retirement.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128, INDIRECT: 256 };
const SOURCE_KEYS = Object.freeze([
  'initialize', 'prepare', 'mask', 'integrate', 'finalize',
  'reduce', 'reset', 'dispatch', 'control', 'publication',
]);

function requireSources(sources) {
  if (!sources || typeof sources !== 'object') throw new TypeError('liquid iso sources required');
  for (const key of SOURCE_KEYS) {
    if (typeof sources[key] !== 'string' || !sources[key].trim()) {
      throw new TypeError(`${key} WGSL required`);
    }
  }
}

function bits(value) {
  return new Uint32Array(Float32Array.of(value).buffer)[0];
}

/** Frozen-field iso search. Source adapter only; not game activation or FPS. */
export async function createLiquidIsoGpu(device, sources, config, options = {}) {
  requireSources(sources);
  const packed = packLiquidIsoSettings(config);
  const {
    volumeWords, policyWords, initWords, dimensionsWords,
    cellCount, nodeCount, maxQueries, queueCapacity, quantum,
  } = packed;
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const retirement = createGpuBufferRetirement(device);
  const storage = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
  const fieldBytes = (8 + nodeCount) * 16;
  const partialSlots = Math.ceil(cellCount / 64);
  const queueBytes = 16 + queueCapacity * 64;
  const cellsBytes = cellCount * 16;
  const headsBytes = cellCount * 4;
  const leafBytes = queueCapacity * 16;
  const partialBytes = partialSlots * 16;
  const quantumBits = bits(quantum);
  const fill = (label, size, flags, words) => {
    const buffer = retirement.own(device.createBuffer({ label, size, usage: flags, mappedAtCreation: true }));
    new Uint32Array(buffer.getMappedRange()).set(words);
    buffer.unmap();
    return retirement.own(buffer);
  };
  const allocate = (label, size, flags = storage) =>
    retirement.own(device.createBuffer({ label, size, usage: flags }));
  const layout = (types, sizes) => device.createBindGroupLayout({
    entries: types.map((type, binding) => ({
      binding, visibility: compute, buffer: { type, minBindingSize: sizes[binding] },
    })),
  });
  const bind = (groupLayout, buffers) => device.createBindGroup({
    layout: groupLayout,
    entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
  });
  const pipeline = (groupLayout, code, entryPoint, label) => {
    const module = device.createShaderModule({ code, label });
    const job = device.createComputePipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [groupLayout] }),
      compute: { module, entryPoint },
      label,
    });
    job.catch(() => {});
    return job;
  };
  const dispatch = (encoder, label, gpu, group, work) => {
    const pass = encoder.beginComputePass({ label });
    pass.setPipeline(gpu);
    pass.setBindGroup(0, group);
    if (typeof work === 'number') pass.dispatchWorkgroups(work);
    else pass.dispatchWorkgroupsIndirect(work.buffer, work.offset);
    pass.end();
  };

  device.pushErrorScope('validation');
  let scopeOpen = true;
  try {
    const initLayout = layout(
      ['uniform', 'read-only-storage', 'storage', 'storage', 'storage'],
      [32, fieldBytes, 112, 48, 48],
    );
    const leafLayout = layout(
      ['uniform', 'read-only-storage', 'storage', 'storage', 'storage', 'storage', 'storage'],
      [112, fieldBytes, cellsBytes, 16, queueBytes, headsBytes, leafBytes],
    );
    const resetLayout = layout(
      ['uniform', 'storage', 'storage', 'storage', 'storage', 'read-only-storage'],
      [16, headsBytes, leafBytes, cellsBytes, partialBytes, 48],
    );
    const gateLayout = layout(
      ['uniform', 'read-only-storage', 'storage'],
      [16, 48, 60],
    );
    const reducerLayout = layout(
      ['uniform', 'read-only-storage', 'storage', 'storage'],
      [32, cellsBytes, partialBytes, 32],
    );
    const controlLayout = layout(
      ['uniform', 'read-only-storage', 'storage'],
      [48, 32, 48],
    );
    const publicationLayout = layout(
      ['uniform', 'read-only-storage', 'read-only-storage', 'storage', 'read-only-storage'],
      [16, 48, fieldBytes, fieldBytes, 32],
    );
    const jobs = [
      pipeline(initLayout, sources.initialize, 'initializeLiquidIso', 'initialize liquid iso'),
      pipeline(leafLayout, sources.prepare, 'boundLiquidVolume', 'liquid iso prepare'),
      pipeline(leafLayout, sources.mask, 'boundLiquidMasks', 'liquid iso mask'),
      pipeline(leafLayout, sources.integrate, 'integrateLiquidLeaves', 'liquid iso integrate'),
      pipeline(leafLayout, sources.finalize, 'finalizeLiquidCells', 'liquid iso finalize'),
      pipeline(leafLayout, sources.finalize, 'auditLiquidLeaves', 'liquid iso audit'),
      pipeline(reducerLayout, sources.reduce, 'reduceLiquidVolume', 'liquid iso reduce'),
      pipeline(resetLayout, sources.reset, 'resetLiquidIsoScratch', 'liquid iso reset'),
      pipeline(gateLayout, sources.dispatch, 'prepareLiquidIsoDispatch', 'liquid iso gate'),
      pipeline(controlLayout, sources.control, 'advanceLiquidIso', 'liquid iso control'),
      pipeline(publicationLayout, sources.publication, 'publishLiquidIso', 'liquid iso publication'),
    ];
    const volumeTemplate = fill('liquid iso volume template', 112, usage.COPY_SRC, volumeWords);
    const policyTemplate = fill('liquid iso policy template', 48, usage.COPY_SRC, policyWords);
    const initUniform = fill('liquid iso init', 32, usage.UNIFORM, initWords);
    const counts = fill('liquid iso counts', 16, usage.UNIFORM, [cellCount, queueCapacity, 0, 0]);
    const resetCounts = fill(
      'liquid iso reset counts', 16, usage.UNIFORM, [cellCount, queueCapacity, partialSlots, 0],
    );
    const publicationDimensions = fill('liquid iso publication dimensions', 16, usage.UNIFORM, dimensionsWords);
    const phaseUniforms = [0, 1].map(phase => fill(
      `liquid iso reduce phase ${phase}`, 32, usage.UNIFORM,
      [cellCount, phase, partialSlots, 0, quantumBits, 0, 0, 0],
    ));
    const volume = allocate('liquid iso volume', 112, usage.STORAGE | usage.UNIFORM | usage.COPY_DST | usage.COPY_SRC);
    const policy = allocate('liquid iso policy', 48, usage.STORAGE | usage.UNIFORM | usage.COPY_DST);
    const state = allocate('liquid iso state', 48);
    const published = allocate('liquid iso published field', fieldBytes);
    const cells = allocate('liquid iso cells', cellsBytes);
    const sourceStatus = allocate('liquid iso source status', 16);
    const queue = allocate('liquid iso leaf queue', queueBytes);
    const heads = allocate('liquid iso heads', headsBytes);
    const leafBounds = allocate('liquid iso leaf bounds', leafBytes);
    const partials = allocate('liquid iso partials', partialBytes);
    const global = allocate('liquid iso global', 32);
    const args = allocate('liquid iso args', 60, usage.STORAGE | usage.INDIRECT);
    const validation = device.popErrorScope();
    scopeOpen = false;
    const initialized = await Promise.allSettled([...jobs, validation]);
    const failed = initialized.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    if (initialized.at(-1).value) throw new Error(initialized.at(-1).value.message);
    const [
      initialize, prepare, mask, integrate, finalize, audit, reduce, reset, gate, control, publication,
    ] = initialized.slice(0, jobs.length).map(result => result.value);

    device.pushErrorScope('validation'); scopeOpen = true;
    const resetGroup = bind(resetLayout, [resetCounts, heads, leafBounds, cells, partials, state]);
    const gateGroup = bind(gateLayout, [counts, state, args]);
    const reduceGroups = phaseUniforms.map(uniform => bind(reducerLayout, [uniform, cells, partials, global]));
    const controlGroup = bind(controlLayout, [policy, global, state]);
    const resourceValidation = device.popErrorScope(); scopeOpen = false;
    const groupError = await resourceValidation;
    if (groupError) throw new Error(groupError.message);
    const resetGroups = Math.ceil(Math.max(cellCount, queueCapacity, partialSlots) / 64);
    const publishGroups = Math.ceil((8 + nodeCount) / 64);
    const leafIndirect = [
      [prepare, 0], [mask, 12], [integrate, 12], [finalize, 24], [audit, 24],
    ];

    return Object.freeze({
      get field() { retirement.assertLive(); return published; },
      get state() { retirement.assertLive(); return state; },
      get sourceStatus() { retirement.assertLive(); return sourceStatus; },
      cellCount, nodeCount, maxQueries, queueCapacity, quantum,
      certify(candidate) {
        retirement.assertLive();
        if (!candidate || !Number.isInteger(candidate.size) || candidate.size !== fieldBytes
          || !(candidate.usage & usage.STORAGE) || retirement.owns(candidate)) {
          throw new RangeError('liquid iso certify needs a distinct full external candidate');
        }
        let submissionScope = false;
        try {
          device.pushErrorScope('validation');
          submissionScope = true;
          const initGroup = bind(initLayout, [initUniform, candidate, volume, policy, state]);
          const leafGroup = bind(leafLayout, [volume, candidate, cells, sourceStatus, queue, heads, leafBounds]);
          const publicationGroup = bind(
            publicationLayout, [publicationDimensions, state, candidate, published, global],
          );
          const encoder = device.createCommandEncoder({ label: 'liquid iso certify' });
          encoder.clearBuffer(state, 0, 48);
          encoder.copyBufferToBuffer(volumeTemplate, 0, volume, 0, 112);
          encoder.copyBufferToBuffer(policyTemplate, 0, policy, 0, 48);
          dispatch(encoder, 'initializeLiquidIso', initialize, initGroup, 1);
          for (let query = 0; query < maxQueries; query++) {
            encoder.clearBuffer(sourceStatus, 0, 16);
            encoder.clearBuffer(queue, 0, 16);
            encoder.clearBuffer(global, 0, 32);
            dispatch(encoder, 'resetLiquidIsoScratch', reset, resetGroup, resetGroups);
            encoder.copyBufferToBuffer(state, 8, volume, 96, 4);
            dispatch(encoder, 'prepareLiquidIsoDispatch', gate, gateGroup, 1);
            for (const [gpu, offset] of leafIndirect) {
              dispatch(encoder, gpu.label ?? 'liquid iso leaf', gpu, leafGroup, { buffer: args, offset });
            }
            dispatch(encoder, 'reduceLiquidVolume0', reduce, reduceGroups[0], { buffer: args, offset: 36 });
            dispatch(encoder, 'reduceLiquidVolume1', reduce, reduceGroups[1], { buffer: args, offset: 48 });
            dispatch(encoder, 'advanceLiquidIso', control, controlGroup, 1);
            dispatch(encoder, 'publishLiquidIso', publication, publicationGroup, publishGroups);
          }
          device.queue.submit([encoder.finish()]);
          const scoped = device.popErrorScope().then(error => {
            if (error) throw new Error(error.message);
          });
          submissionScope = false;
          return Object.freeze({
            field: published, state, sourceStatus, completion: retirement.completion(scoped),
          });
        } catch (error) {
          if (submissionScope) device.popErrorScope().catch(() => {});
          throw error;
        }
      },
      dispose() { return retirement.dispose(); },
    });
  } catch (error) {
    const scoped = scopeOpen ? device.popErrorScope() : Promise.resolve();
    await scoped.catch(() => {});
    await retirement.dispose().catch(() => {});
    throw error;
  }
}
