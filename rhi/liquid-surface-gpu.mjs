import { packLiquidSurfaceParameters } from '../engine/water/surface-field.mjs';

const ENTRIES = ['surfaceClearCells', 'surfaceFitDomain', 'surfaceBuildCells', 'surfaceReconstruct', 'surfacePublish'];
const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128, INDIRECT: 256 };

/** Reconstruct directly from a live committed particle buffer on the same GPU queue. */
export async function createLiquidSurfaceGpu(device, source, spec, options = {}) {
  const fitDomain = options.fitDomain ?? false;
  const growDomain = options.growDomain ?? false;
  const nodeCapacity = options.nodeCapacity ?? spec.nodeCount;
  if (typeof growDomain !== 'boolean' || (growDomain && !fitDomain)
    || !Number.isInteger(nodeCapacity) || nodeCapacity < spec.nodeCount || nodeCapacity > 1048576
    || (!growDomain && nodeCapacity !== spec.nodeCount)) throw new RangeError('invalid surface growth capacity or mode');
  packLiquidSurfaceParameters(spec, 0, { fitDomain, growDomain, nodeCapacity });
  const entries = fitDomain ? ENTRIES : ENTRIES.filter(entry => entry !== 'surfaceFitDomain');
  if (typeof source !== 'string' || !source.trim()) throw new TypeError('surface WGSL required');
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  if (growDomain && !usage.INDIRECT) throw new RangeError('surface growth requires indirect buffer usage');
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = [], pending = new Set(), uniforms = new Set();
  let dead = false, revision = 0, disposal = null, lossRetirement = null;
  const buffer = (label, size, flags) => {
    const result = device.createBuffer({ label, size, usage: flags }); owned.push(result); return result;
  };
  const destroy = () => { for (const resource of owned) resource.destroy(); for (const resource of uniforms) resource.destroy(); uniforms.clear(); };
  const fence = () => Promise.resolve().then(() => device.queue.onSubmittedWorkDone());
  const retainUntilFence = uniform => {
    uniforms.add(uniform);
    const retirement = fence().then(() => { uniform.destroy(); uniforms.delete(uniform); }, () => {
      // A failed query is not evidence that submitted GPU references have retired.
    });
    pending.add(retirement); retirement.then(() => pending.delete(retirement));
    return retirement;
  };
  device.pushErrorScope('validation');
  let scopeOpen = true;
  try {
    const layout = device.createBindGroupLayout({ entries: Array.from({ length: 9 }, (_, binding) => ({
      binding, visibility: compute, buffer: { type: binding === 0 ? 'uniform' : binding === 1 || binding === 7 || binding === 8 ? 'read-only-storage' : 'storage' },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code: source, label: 'shared liquid surface' });
    const pipelines = [];
    for (const entryPoint of entries) pipelines.push(await device.createComputePipelineAsync({
      layout: pipelineLayout, compute: { module, entryPoint }, label: entryPoint,
    }));
    const bytes = (8 + nodeCapacity) * 16, storage = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
    const heads = buffer('surface hash', spec.bucketCount * 4, storage);
    const links = buffer('surface links', 8192 * 4, storage);
    const candidate = buffer('surface candidate', (nodeCapacity + (growDomain ? 3 : Number(fitDomain))) * 16, storage);
    const indirect = growDomain ? buffer('surface dispatch', 16, usage.COPY_DST | usage.INDIRECT) : null;
    const status = buffer('surface status', 16, storage);
    const published = buffer('surface published', bytes, storage);
    const frozen = buffer('surface frozen', bytes, storage);
    const disabledVessel = buffer('surface disabled vessel', 16, storage);
    const error = await device.popErrorScope(); scopeOpen = false;
    if (error) throw new Error(`liquid surface pipeline: ${error.message}`);
    return Object.freeze({
      get field() { if (dead) throw new Error('surface disposed'); return published; },
      get status() { if (dead) throw new Error('surface disposed'); return status; },
      get revision() { return revision; },
      reconstruct(positions, count, vessel = null) {
        if (dead) throw new Error('surface disposed');
        const words = packLiquidSurfaceParameters(spec, count, { withVessel: vessel !== null, fitDomain, growDomain, nodeCapacity });
        if (!positions || positions.size < Math.max(16, count * 16) || !(positions.usage & usage.STORAGE)) throw new RangeError('surface needs a full GPU particle storage buffer');
        if (owned.includes(positions)) throw new RangeError('surface input aliases owned writable resources');
        if (vessel !== null && (!vessel || vessel.size < 48 || !(vessel.usage & usage.STORAGE))) throw new RangeError('surface needs full GPU vessel state');
        if (vessel !== null && (owned.includes(vessel) || vessel === positions)) throw new RangeError('surface vessel aliases another resource');
        const uniform = device.createBuffer({ size: 80, usage: usage.UNIFORM, mappedAtCreation: true, label: 'surface immutable parameters' });
        let submitted = false;
        let submissionScope = false;
        try {
          device.pushErrorScope('validation'); submissionScope = true;
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          const buffers = [uniform, positions, heads, links, candidate, status, published, frozen, vessel ?? disabledVessel];
          const group = device.createBindGroup({ layout, entries: buffers.map((b, binding) => ({ binding, resource: { buffer: b } })) });
          const encoder = device.createCommandEncoder({ label: 'liquid surface reconstruction' });
          encoder.copyBufferToBuffer(published, 0, frozen, 0, bytes);
          const lanes = [Math.max(4, spec.bucketCount), ...(fitDomain ? [1] : []), Math.max(1, count), spec.nodeCount, Math.max(8, nodeCapacity)];
          for (let i = 0; i < pipelines.length; i++) {
            const reconstructIndirect = growDomain && entries[i] === 'surfaceReconstruct';
            if (reconstructIndirect) encoder.copyBufferToBuffer(candidate, 32, indirect, 0, 16);
            const pass = encoder.beginComputePass({ label: entries[i] });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            if (reconstructIndirect) pass.dispatchWorkgroupsIndirect(indirect, 0);
            else pass.dispatchWorkgroups(Math.ceil(lanes[i] / 64));
            pass.end();
          }
          device.queue.submit([encoder.finish()]); submitted = true; revision++;
          retainUntilFence(uniform);
          const validation = device.popErrorScope().then(error => { if (error) throw new Error(`surface submission: ${error.message}`); });
          submissionScope = false;
          const completion = Promise.all([fence(), validation]).then(() => undefined);
          // Observe validation internally too; callers still receive its rejection.
          completion.catch(() => {});
          // Completion is queue completion, NOT a successful shader status or a snapshot.
          return Object.freeze({ field: published, status, revision, completion });
        } catch (error) {
          if (submitted) {
            if (!uniforms.has(uniform)) retainUntilFence(uniform);
          } else uniform.destroy();
          if (submissionScope) device.popErrorScope().catch(() => {});
          throw error;
        }
      },
      dispose() {
        if (!disposal) {
          dead = true;
          // Includes downstream render reads queued before dispose, not just reconstruction.
          const attempt = fence().then(async () => { await Promise.all(pending); destroy(); }, error => {
            // Keep resources, but a healthy device may permit a later fence retry.
            if (disposal === attempt) disposal = null;
            if (device.lost && !lossRetirement) lossRetirement = device.lost.then(async () => {
              await Promise.all(pending); destroy();
            });
            throw error;
          });
          disposal = attempt;
        }
        return disposal;
      },
    });
  } catch (error) {
    destroy();
    if (scopeOpen) await device.popErrorScope();
    throw error;
  }
}
