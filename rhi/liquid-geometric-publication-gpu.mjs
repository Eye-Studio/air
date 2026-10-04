import { packGeometricPublication, validateGeometricPublicationWork } from '../engine/water/geometric-publication.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const ENTRIES = ['clearGeometricPublication', 'validateGeometricPublication', 'publishGeometricPublication'];

/** Same-queue model2 publication. Reconstruction owns nodes/status, never this adapter. */
export async function createGeometricPublicationGpu(device, source, spec, options = {}) {
  const packet = packGeometricPublication({ ...spec, particleCount: 0 });
  if (typeof source !== 'string' || !source.trim()) throw new TypeError('geometric publication WGSL required');
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = [], uniforms = new Set();
  let dead = false, disposal = null, lossRetirement = null, revision = 0;
  const bytes = (8 + packet.nodeCount) * 16;
  const buffer = (label, size, flags) => {
    const result = device.createBuffer({ label, size, usage: flags }); owned.push(result); return result;
  };
  const destroy = () => {
    for (const resource of owned) resource.destroy();
    for (const resource of uniforms) resource.destroy();
    uniforms.clear();
  };
  const fence = () => Promise.resolve().then(() => device.queue.onSubmittedWorkDone());
  const retireOnLoss = () => {
    if (device.lost && !lossRetirement) lossRetirement = device.lost.then(() => { dead = true; destroy(); });
  };
  device.pushErrorScope('validation');
  let scopeOpen = true;
  try {
    const layout = device.createBindGroupLayout({ entries: Array.from({ length: 8 }, (_, binding) => ({
      binding, visibility: compute, buffer: {
        type: binding === 0 ? 'uniform' : binding === 5 || binding === 6 ? 'storage' : 'read-only-storage',
        minBindingSize: binding === 0 ? 80 : binding === 4 ? 48 : 16,
      },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code: source, label: 'shared geometric liquid publication' });
    const pipelineJobs = [];
    for (const entryPoint of ENTRIES) {
      const job = device.createComputePipelineAsync({
        layout: pipelineLayout, compute: { module, entryPoint }, label: entryPoint,
      });
      job.catch(() => {}); // A later synchronous allocation failure still observes each job.
      pipelineJobs.push(job);
    }
    const storage = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
    const queries = buffer('geometric publication lattice', packet.queries.byteLength, storage);
    const status = buffer('geometric publication status', 16, storage);
    const field = buffer('geometric publication field', bytes, storage);
    const frozen = buffer('geometric publication previous', bytes, storage);
    device.queue.writeBuffer(queries, 0, packet.queries);
    const scopedValidation = device.popErrorScope(); scopeOpen = false;
    // GPU scopes are device-wide. Close synchronously before yielding to another owner.
    const initialized = await Promise.allSettled([...pipelineJobs, scopedValidation]);
    const rejected = initialized.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    const pipelines = initialized.slice(0, pipelineJobs.length).map(result => result.value);
    const error = initialized.at(-1).value;
    if (error) throw new Error(`geometric publication pipeline: ${error.message}`);
    return Object.freeze({
      get queries() { if (dead) throw new Error('geometric publication disposed'); return queries; },
      get field() { if (dead) throw new Error('geometric publication disposed'); return field; },
      get status() { if (dead) throw new Error('geometric publication disposed'); return status; },
      nodeCount: packet.nodeCount,
      sourceKind: packet.sourceKind,
      publish({ nodes, sourceStatus, vessel, particleCount }) {
        if (dead) throw new Error('geometric publication disposed');
        validateGeometricPublicationWork(packet.nodeCount, particleCount, packet.sourceKind);
        const inputs = [nodes, sourceStatus, vessel], sizes = [packet.nodeCount * 16, 16, 48];
        if (new Set(inputs).size !== inputs.length || inputs.some((b, i) => !b
          || !Number.isInteger(b.size) || b.size < sizes[i] || !(b.usage & usage.STORAGE)
          || owned.includes(b))) throw new RangeError('geometric publication needs distinct full external storage buffers');
        const words = packet.words.slice(); words[16] = particleCount;
        const uniform = device.createBuffer({ label: 'geometric immutable publication parameters',
          size: 80, usage: usage.UNIFORM, mappedAtCreation: true });
        let submitted = false, submissionScope = false;
        try {
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          device.pushErrorScope('validation'); submissionScope = true;
          const resources = [uniform, queries, nodes, sourceStatus, vessel, status, field, frozen];
          const group = device.createBindGroup({ layout, entries: resources.map((b, binding) => ({ binding, resource: { buffer: b } })) });
          const encoder = device.createCommandEncoder({ label: 'geometric liquid coherent publication' });
          encoder.copyBufferToBuffer(field, 0, frozen, 0, bytes);
          const lanes = [4, packet.nodeCount, 8 + packet.nodeCount];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: ENTRIES[i] });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.ceil(lanes[i] / 64)); pass.end();
          }
          device.queue.submit([encoder.finish()]); submitted = true; uniforms.add(uniform); revision++;
          const validation = device.popErrorScope().then(error => {
            if (error) throw new Error(`geometric publication submission: ${error.message}`);
          });
          submissionScope = false;
          const retiredUniforms = Array.from(uniforms);
          const retirement = fence().then(() => {
            // This fence also retires uniforms retained after an earlier failed fence.
            for (const retired of retiredUniforms) { retired.destroy(); uniforms.delete(retired); }
          }, error => { retireOnLoss(); throw error; });
          const completion = Promise.allSettled([retirement, validation]).then(results => {
            const rejected = results.find(result => result.status === 'rejected');
            if (rejected) throw rejected.reason;
          });
          completion.catch(() => {});
          // Queue completion does not prove the GPU status accepted this field.
          return Object.freeze({ field, status, revision, completion });
        } catch (error) {
          if (!submitted) uniform.destroy();
          else uniforms.add(uniform);
          if (submissionScope) device.popErrorScope().catch(() => {});
          throw error;
        }
      },
      dispose() {
        dead = true;
        if (!disposal) {
          const attempt = fence().then(destroy, error => {
            if (disposal === attempt) disposal = null;
            retireOnLoss();
            throw error;
          });
          disposal = attempt;
        }
        return disposal;
      },
    });
  } catch (error) {
    const validation = scopeOpen ? device.popErrorScope() : Promise.resolve(null);
    scopeOpen = false;
    validation.catch(() => {});
    // The only initialization queue operation is writeBuffer: fence it before teardown.
    try { await fence(); destroy(); }
    catch { retireOnLoss(); }
    await validation.catch(() => {});
    throw error;
  }
}
