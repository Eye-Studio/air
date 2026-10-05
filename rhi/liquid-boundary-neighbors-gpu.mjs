import { validateBoundaryCountSnapshot } from './liquid-boundary-count-gpu.mjs';
import { BOUNDARY_NEIGHBOR_ENTRIES as ENTRIES, packBoundaryNeighborParameters } from '../engine/water/boundary-neighbor-parameters.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const destroy = b => { try { b?.destroy(); } catch { /* partial cleanup */ } };

/** GPU topology only: caller owns submission, frozen positions and retirement fences. */
export async function createLiquidBoundaryNeighborsGpu(device, source, options = {}) {
  const { sortCapacity, maxEdges, kernelSupport } = options;
  const maxVisits = options.maxVisits ?? 2_000_000;
  const pack = extra => packBoundaryNeighborParameters({ sortCapacity, maxEdges, kernelSupport, maxVisits, ...extra });
  pack({ count: 0 });
  if (typeof source !== 'string' || !source.trim()) throw new TypeError('boundary neighbor WGSL required');
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = [];
  let scopeOpen = false;
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const layout = device.createBindGroupLayout({ entries: Array.from({ length: 9 }, (_, binding) => ({
      binding, visibility: compute, buffer: { type: binding === 0 ? 'uniform' : binding === 1 || binding >= 7 ? 'read-only-storage' : 'storage',
        minBindingSize: binding === 0 ? 64 : binding <= 2 || binding === 6 ? 16 : 4 },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code: source, label: 'shared boundary GPU spatial CSR' });
    const jobs = ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } });
      job.catch(() => {}); return job;
    });
    const allocate = (label, size) => {
      const b = device.createBuffer({ label, size, usage: usage.STORAGE | usage.COPY_SRC });
      owned.push(b); return b;
    };
    const rawBytes = sortCapacity * 16;
    const raw = allocate('boundary sorted cells and prefix blocks', rawBytes + Math.ceil(sortCapacity / 64) * 16);
    const counts = allocate('boundary neighbor row counts', sortCapacity * 4);
    const offsets = allocate('boundary private offsets', (sortCapacity + 1) * 4);
    const neighbors = allocate('boundary private neighbors', maxEdges * 4);
    const status = allocate('boundary neighbor status', 16);
    const emptyOffsets = allocate('unused static offsets', 4);
    const emptyNeighbors = allocate('unused static neighbors', 4);
    const scope = device.popErrorScope(); scopeOpen = false;
    const results = await Promise.allSettled([...jobs, scope]);
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (results.at(-1).value) throw Error(results.at(-1).value.message);
    const pipelines = results.slice(0, ENTRIES.length).map(r => r.value);
    let dead = false;
    return Object.freeze({
      sortCapacity, maxEdges,
      get status() { if (dead) throw Error('boundary neighbors destroyed'); return status; },
      encode(encoder, { positions, count, timestampWrites, phaseTimestampWrites,
        staticCache, staticRevision, countSnapshot } = {}) {
        if (dead) throw Error('boundary neighbors destroyed');
        const reuseStatic = staticCache !== undefined;
        const staticIndexed = staticCache?.indexed === true;
        const countF = staticCache?.countF ?? 0;
        const cacheNeighborWords = staticIndexed ? staticCache.neighborWords : 0;
        const stageOptions = { count, reuseStatic, countF, staticIndexed, cacheNeighborWords };
        const base = pack(stageOptions);
        const activeSortCapacity = staticIndexed ? 2 ** Math.ceil(Math.log2(Math.max(1, countF))) : sortCapacity;
        if (timestampWrites && phaseTimestampWrites)
          throw new TypeError('choose enclosing or phase timestamps, not both');
        if ((activeSortCapacity === 1 || (reuseStatic && !staticIndexed)) && phaseTimestampWrites?.[2])
          throw new RangeError('sort timestamps require a sort dispatch');
        if (!positions || !Number.isInteger(positions.size) || positions.size < Math.max(16, count * 16)
          || positions.size % 16 || !(positions.usage & usage.STORAGE) || owned.includes(positions))
          throw new RangeError('boundary neighbor external positions');
        if (!encoder || typeof encoder.beginComputePass !== 'function') throw new TypeError('boundary neighbor encoder');
        const cachedOffsets = staticCache?.offsets ?? emptyOffsets;
        const cachedNeighbors = staticCache?.neighbors ?? emptyNeighbors;
        if (reuseStatic) {
          if (staticCache.count !== count || staticCache.kernelSupport !== Math.fround(kernelSupport)
            || (staticIndexed && staticCache.sortCapacity !== sortCapacity)
            || typeof staticRevision !== 'string' || !staticRevision || staticCache.staticRevision !== staticRevision)
            throw new RangeError('boundary static cache epoch/count/support');
          const sources = [cachedOffsets, cachedNeighbors];
          if (sources[0] === sources[1] || sources.some(b => !b || !Number.isInteger(b.size) || b.size % 4
            || !(b.usage & usage.STORAGE) || b === positions || owned.includes(b))
            || cachedOffsets.size !== (count + 1) * 4 + (count - staticCache.countF) * 16 || cachedNeighbors.size < 4
            || (staticIndexed ? cachedNeighbors.size !== cacheNeighborWords * 4 + sortCapacity * 16
              : cachedNeighbors.size > maxEdges * 4))
            throw new RangeError('boundary static cache resources/alias');
        }
        if (countSnapshot !== undefined && reuseStatic)
          throw new RangeError('boundary neighbor countSnapshot with staticCache');
        const peers = [positions, raw, counts, offsets, neighbors, status, cachedOffsets, cachedNeighbors];
        if (new Set(peers).size !== peers.length)
          throw new RangeError('boundary neighbor aliased buffers');
        let snapshotBuffer;
        if (countSnapshot !== undefined) {
          if (typeof validateBoundaryCountSnapshot !== 'function')
            throw new Error('boundary count snapshot validator unavailable');
          snapshotBuffer = validateBoundaryCountSnapshot(countSnapshot, usage, peers);
        }
        if (snapshotBuffer && typeof encoder.copyBufferToBuffer !== 'function')
          throw new TypeError('boundary neighbor encoder');
        const stages = [[0, base, sortCapacity], [1, base, Math.max(1, count)]];
        if (!reuseStatic || staticIndexed) for (let k = 2; k <= activeSortCapacity; k *= 2) for (let j = k / 2; j >= 1; j /= 2)
          stages.push([2, pack({ ...stageOptions, sortK: k, sortJ: j }), activeSortCapacity]);
        stages.push([3, base, Math.max(1, count)], [4, base, Math.max(1, count)], [5, base, 1],
          [6, base, Math.max(1, count)], [7, base, Math.max(1, count)], [8, base, 1]);
        const uniforms = [];
        try {
          // Allocation/binding errors occur before changing the caller's command stream.
          const commands = stages.map(([entry, words, lanes]) => {
            const uniform = device.createBuffer({ size: 64,
              usage: snapshotBuffer ? usage.UNIFORM | usage.COPY_DST : usage.UNIFORM, mappedAtCreation: true });
            uniforms.push(uniform);
            new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
            const buffers = [uniform, positions, raw, counts, offsets, neighbors, status, cachedOffsets, cachedNeighbors];
            const group = device.createBindGroup({ layout,
              entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer,
                size: binding === 1 ? Math.max(16, count * 16) : binding === 4
                  ? (count + 1) * 4 : buffer.size } })) });
            return { entry, lanes, group, words, uniform };
          });
          if (snapshotBuffer) for (const command of commands)
            encoder.copyBufferToBuffer(snapshotBuffer, 0, command.uniform, 0, 4);
          for (const { entry, lanes, group, words } of commands) {
            const phaseTiming = phaseTimestampWrites?.[entry];
            const first = entry !== 2 || (words[8] === 2 && words[9] === 1);
            const last = entry !== 2 || (words[8] === activeSortCapacity && words[9] === 1);
            const timing = phaseTiming && (first || last)
              ? { querySet: phaseTiming.querySet,
                ...(first ? { beginningOfPassWriteIndex: phaseTiming.beginningOfPassWriteIndex } : {}),
                ...(last ? { endOfPassWriteIndex: phaseTiming.endOfPassWriteIndex } : {}) }
              : timestampWrites && (entry === 0 || entry === 8)
              ? { querySet: timestampWrites.querySet,
                ...(entry === 0 ? { beginningOfPassWriteIndex: timestampWrites.beginningOfPassWriteIndex }
                  : { endOfPassWriteIndex: timestampWrites.endOfPassWriteIndex }) } : undefined;
            const pass = encoder.beginComputePass({ label: ENTRIES[entry], ...(timing ? { timestampWrites: timing } : {}) });
            pass.setPipeline(pipelines[entry]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.ceil(lanes / 64)); pass.end();
          }
          return Object.freeze({ offsets, neighbors, raw, rawBytes, status, count, offsetBytes: (count + 1) * 4,
            uniforms: Object.freeze(uniforms), dispatches: commands.length });
        } catch (error) { uniforms.forEach(destroy); throw error; }
      },
      destroy() { if (dead) return; dead = true; owned.forEach(destroy); },
    });
  } catch (error) {
    owned.forEach(destroy);
    if (scopeOpen) await device.popErrorScope().catch(() => {});
    throw error;
  }
}
