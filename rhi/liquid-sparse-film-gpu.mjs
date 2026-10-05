import { createLiquidFilmSpec } from '../engine/water/liquid-film.mjs';
import { packLiquidSparseParameters } from './liquid-sparse-support-gpu.mjs';

const ENTRIES = Object.freeze(['clearSparseFilmField', 'prepareSparseFilmField',
  'validateSparseFilmTiles', 'validateSparseFilmCoverage', 'admitSparseFilmPlan',
  'reconstructSparseFilmField', 'validateSparseFilmField', 'publishSparseFilmField']);
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const MIN_NORMAL = 2 ** -126;

export function packSparseLiquidFilmParameters(options = {}) {
  const depositCapacity = options.depositCapacity, referenceCapacity = options.referenceCapacity,
    tileCapacity = options.tileCapacity, nodeCapacity = options.nodeCapacity,
    pitch = options.pitch, tileCells = options.tileCells ?? 8,
    maxTotalVisits = options.maxTotalVisits ?? 16777216, spec = options.spec;
  if (!Number.isInteger(depositCapacity) || depositCapacity < 1 || depositCapacity > 8192
    || !Number.isInteger(nodeCapacity) || nodeCapacity < 1 || nodeCapacity > 1048576
    || !Number.isInteger(maxTotalVisits) || maxTotalVisits < 1 || maxTotalVisits > 1000000000) {
    throw new RangeError('invalid sparse film deposit/node/work capacity');
  }
  const canonical = createLiquidFilmSpec(spec);
  if (canonical.footprintM !== spec.footprintM || canonical.floorY !== spec.floorY
    || canonical.maxVisits !== spec.maxVisits) {
    throw new RangeError('liquid film canonical metrics/visits');
  }
  packLiquidSparseParameters({
    count: 0, referenceCapacity, tileCapacity, pitch, supportRadius: spec.footprintM,
    tileCells, planarFilm: true,
  });
  if (typeof pitch !== 'number' || !Number.isFinite(pitch) || Math.fround(pitch) < MIN_NORMAL
    || !Number.isFinite(Math.fround(pitch))) {
    throw new RangeError('sparse film pitch requires positive normal float32');
  }
  const words = new Uint32Array(12), floats = new Float32Array(words.buffer);
  words.set([depositCapacity, referenceCapacity, tileCapacity, nodeCapacity]);
  floats.set([pitch, spec.footprintM, spec.floorY, tileCells], 4);
  words.set([spec.maxVisits, maxTotalVisits, 32 + tileCapacity * 4 + nodeCapacity * 4, 0], 8);
  return words;
}

/** GPU indexed planar film height/slopes. Caller owns submit and retirement fences. */
export async function createSparseLiquidFilmGpu(device, assembledSource, options = {}) {
  if (typeof assembledSource !== 'string' || !assembledSource.trim()) {
    throw new TypeError('assembled sparse film WGSL required');
  }
  const spec = Object.freeze({ ...createLiquidFilmSpec(options.spec) });
  const parameters = Object.freeze({
    depositCapacity: options.depositCapacity ?? 8192,
    referenceCapacity: options.referenceCapacity ?? 8192,
    tileCapacity: options.tileCapacity ?? 2048,
    nodeCapacity: options.nodeCapacity ?? 1048576,
    pitch: options.pitch, tileCells: options.tileCells ?? 8, spec,
    maxTotalVisits: options.maxTotalVisits ?? 16777216,
  });
  const packet = packSparseLiquidFilmParameters(parameters), byteLength = packet[10] * 4;
  const usage = Object.freeze({ ...options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE });
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = new Set();
  const release = () => {
    const errors = [];
    for (const buffer of owned) {
      try { buffer.destroy(); owned.delete(buffer); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'sparse film resource destruction');
  };
  const alloc = (label, size) => {
    const buffer = device.createBuffer({
      label, size, usage: usage.STORAGE | usage.COPY_SRC | usage.COPY_DST,
    });
    owned.add(buffer); return buffer;
  };
  let scopeDepth = 0;
  const closeScopes = async () => {
    const pending = [];
    while (scopeDepth > 0) { scopeDepth--; pending.push(device.popErrorScope()); }
    const results = await Promise.allSettled(pending);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    const captured = results.find(result => result.value);
    if (captured) throw Error(captured.value.message);
  };
  try {
    device.pushErrorScope('validation'); scopeDepth++;
    device.pushErrorScope('out-of-memory'); scopeDepth++;
    const layout = device.createBindGroupLayout({
      entries: Array.from({ length: 9 }, (_, binding) => ({
        binding, visibility: compute, buffer: {
          type: binding === 0 ? 'uniform'
            : [1, 2, 3, 4, 8].includes(binding) ? 'read-only-storage' : 'storage',
          minBindingSize: binding === 0 || binding === 4 ? 48 : 16,
        },
      })),
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code: assembledSource, label: 'shared sparse film core' });
    const jobs = ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({
        layout: pipelineLayout, compute: { module, entryPoint }, label: entryPoint,
      });
      job.catch(() => {}); return job;
    });
    const compiled = await Promise.allSettled(jobs);
    await closeScopes();
    const pipelineFailed = compiled.find(result => result.status === 'rejected');
    if (pipelineFailed) throw pipelineFailed.reason;
    const pipelines = compiled.map(result => result.value);
    device.pushErrorScope('validation'); scopeDepth++;
    device.pushErrorScope('out-of-memory'); scopeDepth++;
    const candidate = alloc('sparse film candidate', byteLength);
    const status = alloc('sparse film status', 16);
    const published = alloc('sparse film publication', byteLength);
    const frozen = alloc('sparse film frozen', byteLength);
    await closeScopes();
    let dead = false;
    return Object.freeze({
      parameters, byteLength,
      get field() { if (dead) throw Error('sparse film owner destroyed'); return published; },
      get status() { if (dead) throw Error('sparse film owner destroyed'); return status; },
      encode(encoder, { deposits, plan, planStatus, planParameters, vessel } = {}) {
        if (dead) throw Error('sparse film owner destroyed');
        const words = packSparseLiquidFilmParameters(parameters);
        const topology = packLiquidSparseParameters({ ...planParameters, count: 0 });
        const topologyMetric = new Float32Array(topology.buffer);
        if (planParameters?.planarFilm !== true || topology[1] !== words[1] || topology[2] !== words[2]
          || topology[4] !== words[4] || topology[5] !== words[5] || topology[6] !== words[7]
          || topologyMetric[7] !== 2) {
          throw new RangeError('sparse film planner ABI mismatch');
        }
        const planBytes = (8 + parameters.tileCapacity * 4 + parameters.referenceCapacity) * 4;
        const depositBytes = Math.min(deposits?.size ?? 0, parameters.depositCapacity * 16);
        const input = [deposits, plan, planStatus, vessel];
        const sizes = [depositBytes, planBytes, 16, 48];
        if (!Number.isInteger(depositBytes) || depositBytes < 16 || depositBytes % 16
          || !Number.isInteger(deposits?.size) || deposits.size % 16 || deposits.size < 16) {
          throw new RangeError('sparse film requires distinct external deposits/plan/status/vessel');
        }
        if (new Set(input).size !== input.length || input.some((buffer, i) => !buffer
          || !Number.isInteger(buffer.size) || buffer.size < sizes[i]
          || !(buffer.usage & usage.STORAGE) || owned.has(buffer))) {
          throw new RangeError('sparse film requires distinct external deposits/plan/status/vessel');
        }
        if (!encoder?.copyBufferToBuffer || !encoder?.beginComputePass) {
          throw new TypeError('command encoder required');
        }
        const uniform = device.createBuffer({
          size: 48, usage: usage.UNIFORM, mappedAtCreation: true,
          label: 'sealed sparse film parameters',
        });
        try {
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          const buffers = [uniform, deposits, plan, planStatus, vessel, candidate, status, published, frozen];
          const bindingSizes = [48, depositBytes, planBytes, 16, 48, byteLength, 16, byteLength, byteLength];
          const group = device.createBindGroup({
            layout, entries: buffers.map((buffer, binding) => ({
              binding, resource: { buffer, size: bindingSizes[binding] },
            })),
          });
          encoder.copyBufferToBuffer(published, 0, frozen, 0, byteLength);
          const lanes = [words[10] / 4, 1, parameters.tileCapacity, parameters.depositCapacity,
            1, parameters.nodeCapacity, 1, words[10] / 4];
          ENTRIES.forEach((entry, i) => {
            const pass = encoder.beginComputePass({ label: `sparse-film-${entry}` });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(i === 1 || i === 4 || i === 6 ? 1 : Math.ceil(lanes[i] / 64)); pass.end();
          });
          return Object.freeze({ field: published, status, uniforms: Object.freeze([uniform]) });
        } catch (error) {
          try { uniform.destroy(); } catch (cleanupError) {
            const wrapped = new AggregateError([error, cleanupError], 'sparse film encode cleanup', {cause:error});
            wrapped.retireResources = () => uniform.destroy();
            throw wrapped;
          }
          throw error;
        }
      },
      destroy() { dead = true; release(); },
    });
  } catch (error) {
    while (scopeDepth > 0) {
      scopeDepth--; try { await device.popErrorScope(); } catch { /* original failure */ }
    }
    try { release(); } catch (cleanupError) {
      const wrapped = new AggregateError([error, cleanupError], 'sparse film initialization cleanup', {cause:error});
      wrapped.retireResources = release;
      throw wrapped;
    }
    throw error;
  }
}
