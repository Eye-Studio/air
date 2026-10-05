import { validateLiquidRenderCounts, snapshotLiquidRenderCount } from './liquid-render-counts.mjs';

const ENTRIES = Object.freeze(['clearSparseSupport', 'enumerateSparseSupport',
  'sortSparseSupport', 'compactSparseSupport', 'validateSparseSupport', 'publishSparseSupport']);
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const MIN_NORMAL = 2 ** -126;

export function packLiquidSparseParameters({ count, referenceCapacity, tileCapacity,
  pitch, supportRadius, tileCells = 8, sortK = 0, sortJ = 0, planarFilm = false } = {}) {
  if (typeof planarFilm !== 'boolean') throw new TypeError('planarFilm requires boolean');
  if (!Number.isInteger(count) || count < 0 || count > 8192
    || !Number.isInteger(referenceCapacity) || referenceCapacity < 1 || referenceCapacity > 32768
    || (referenceCapacity & (referenceCapacity - 1)) !== 0
    || !Number.isInteger(tileCapacity) || tileCapacity < 1 || tileCapacity > 2048
    || !Number.isInteger(tileCells) || tileCells < 2 || tileCells > 16) {
    throw new RangeError('invalid sparse support capacities');
  }
  for (const value of [pitch, supportRadius]) {
    if (typeof value !== 'number' || !Number.isFinite(value)
      || Math.fround(value) < MIN_NORMAL || !Number.isFinite(Math.fround(value))) {
      throw new RangeError('sparse support metrics require positive normal float32');
    }
  }
  if (!Number.isInteger(sortK) || !Number.isInteger(sortJ)
    || !((sortK === 0 && sortJ === 0) || (sortK >= 2 && sortK <= referenceCapacity
      && !(sortK & (sortK - 1)) && sortJ > 0 && sortJ < sortK && !(sortJ & (sortJ - 1))))) {
    throw new RangeError('invalid sparse sort stage');
  }
  const words = new Uint32Array(12), floats = new Float32Array(words.buffer);
  words.set([count, referenceCapacity, tileCapacity, 0]);
  floats.set([pitch, supportRadius, tileCells, planarFilm ? 2 : 0], 4);
  words.set([sortK, sortJ, 8 + tileCapacity * 4 + referenceCapacity, 0], 8);
  return words;
}

function destroy(buffer) { try { buffer?.destroy(); } catch { /* partial cleanup */ } }

/** Caller owns queue ordering, uniform retirement and the final destruction fence. */
export async function createLiquidSparseSupportGpu(device, source, options = {}) {
  const planarFilm = options.planarFilm === undefined ? false : options.planarFilm;
  if (typeof planarFilm !== 'boolean') throw new TypeError('planarFilm requires boolean');
  const parameters = Object.freeze({ referenceCapacity: options.referenceCapacity ?? 4096,
    tileCapacity: options.tileCapacity ?? 1024, pitch: options.pitch,
    supportRadius: options.supportRadius, tileCells: options.tileCells ?? 8, planarFilm });
  const packet = packLiquidSparseParameters({ ...parameters, count: 0 });
  if (typeof source !== 'string' || !source.trim()) throw new TypeError('assembled sparse WGSL required');
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const words = packet[10], bytes = words * 4;
  const owned = [];
  const alloc = (label, size) => {
    const buffer = device.createBuffer({ label, size,
      usage: usage.STORAGE | usage.COPY_SRC | usage.COPY_DST });
    owned.push(buffer); return buffer;
  };
  device.pushErrorScope('validation');
  let scopeOpen = true;
  try {
    const layout = device.createBindGroupLayout({ label: 'sparse support ABI',
      entries: Array.from({ length: 7 }, (_, binding) => ({ binding, visibility: compute,
        buffer: { type: binding === 0 ? 'uniform'
          : binding === 1 || binding === 6 ? 'read-only-storage' : 'storage',
        minBindingSize: binding === 0 ? 48 : 16 } })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code: source, label: 'shared sparse support' });
    const jobs = ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({ label: entryPoint, layout: pipelineLayout,
        compute: { module, entryPoint } });
      job.catch(() => {}); return job;
    });
    const raw = alloc('sparse support raw references', parameters.referenceCapacity * 16);
    const status = alloc('sparse support status', 16);
    const candidate = alloc('sparse support candidate', bytes);
    const published = alloc('sparse support published', bytes);
    const frozen = alloc('sparse support frozen', bytes);
    const validation = device.popErrorScope(); scopeOpen = false;
    const settled = await Promise.allSettled([...jobs, validation]);
    const failed = settled.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    if (settled.at(-1).value) throw new Error(settled.at(-1).value.message);
    const pipelines = settled.slice(0, ENTRIES.length).map(result => result.value);
    let dead = false;
    return Object.freeze({
      parameters, byteLength: bytes,
      get plan() { if (dead) throw new Error('sparse support destroyed'); return published; },
      get status() { if (dead) throw new Error('sparse support destroyed'); return status; },
      encode(encoder, { positions, count, counts } = {}) {
        if (dead) throw new Error('sparse support destroyed');
        const base = packLiquidSparseParameters({ ...parameters, count });
        if (!positions || !Number.isInteger(positions.size) || positions.size < Math.max(16, count * 16)
          || !(positions.usage & usage.STORAGE) || owned.includes(positions)) {
          throw new RangeError('sparse support requires external particle storage');
        }
        const dynamicCount = validateLiquidRenderCounts(counts, usage, [positions, ...owned]);
        if (!encoder?.copyBufferToBuffer || !encoder?.beginComputePass) {
          throw new TypeError('sparse support command encoder required');
        }
        const uniforms = [];
        const stages = [[0, base, Math.max(parameters.referenceCapacity, words)],
          [1, base, 1]];
        for (let k = 2; k <= parameters.referenceCapacity; k *= 2) {
          for (let j = k / 2; j >= 1; j /= 2) {
            stages.push([2, packLiquidSparseParameters({ ...parameters, count, sortK: k, sortJ: j }),
              parameters.referenceCapacity]);
          }
        }
        stages.push([3, base, 1], [4, base, 1], [5, base, words]);
        try {
          // Build immutable descriptors before mutating the caller's command stream.
          const commands = stages.map(([entry, data, lanes]) => {
            const uniform = device.createBuffer({ label: `sparse ${ENTRIES[entry]} parameters`,
              size: 48, usage: usage.UNIFORM | (dynamicCount ? usage.COPY_DST : 0), mappedAtCreation: true });
            uniforms.push(uniform);
            new Uint32Array(uniform.getMappedRange()).set(data); uniform.unmap();
            const buffers = [uniform, positions, raw, status, candidate, published, frozen];
            const group = device.createBindGroup({ layout, entries: buffers.map((buffer, binding) =>
              ({ binding, resource: { buffer, size: binding === 1 ? Math.max(16, count * 16) : buffer.size } })) });
            return { entry, group, lanes };
          });
          if (dynamicCount) {
            for (const uniform of uniforms) {
              snapshotLiquidRenderCount(encoder, counts, uniform,
                {countOffset:parameters.planarFilm?4:0,rejectionOffset:12});
            }
          }
          encoder.copyBufferToBuffer(published, 0, frozen, 0, bytes);
          for (const { entry, group, lanes } of commands) {
            const pass = encoder.beginComputePass({ label: `sparse-${ENTRIES[entry]}` });
            pass.setPipeline(pipelines[entry]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(entry === 1 || entry === 3 || entry === 4 ? 1 : Math.ceil(lanes / 64));
            pass.end();
          }
          return Object.freeze({ plan: published, status, uniforms: Object.freeze(uniforms),
            dispatches: commands.length });
        } catch (error) {
          // Caller must discard this encoder after any encoding failure.
          uniforms.forEach(destroy); throw error;
        }
      },
      destroy() { if (dead) return; dead = true; owned.forEach(destroy); },
    });
  } catch (error) {
    if (scopeOpen) { try { await device.popErrorScope(); } catch { /* original error */ } }
    owned.forEach(destroy); throw error;
  }
}

export const LiquidSparseSupportGpuAbi = Object.freeze({ entries: ENTRIES, uniformBytes: 48,
  headerWords: 8, tileWords: 4, maxReferenceCapacity: 32768, maxTileCapacity: 2048 });
