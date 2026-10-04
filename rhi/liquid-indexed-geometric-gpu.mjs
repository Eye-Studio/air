import { packIndexedGeometricParameters } from '../engine/water/indexed-geometric-packet.mjs';
import { createGpuBufferRetirement } from './gpu-buffer-retirement.mjs';

const USAGE = { COPY_SRC:4, COPY_DST:8, UNIFORM:64, STORAGE:128 };
const ENTRIES = ['clearGeometricField', 'reconstructGeometricField',
  'reconstructIndexedGeometricField', 'publishGeometricField'];

/** Indexed producer; inputs are solver-local vec4s, outputs bind directly to publication. */
export async function createIndexedGeometricGpu(device, source, {
  queryCount, maxParticles = 8192, geometry, bucketCount = 4096,
} = {}, options = {}) {
  const capacity = packIndexedGeometricParameters(queryCount,maxParticles,geometry,{bucketCount});
  const metrics = new Float32Array(capacity.words.buffer);
  const stableGeometry = { influenceM:metrics[4], radiusM:metrics[5], maxVisits:metrics[6] };
  if (typeof source !== 'string' || !source.trim()) throw new TypeError('indexed geometric WGSL required');
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const retirement = createGpuBufferRetirement(device);
  const storage = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
  const outputBytes = Math.max(queryCount,capacity.indexSlots)*16;
  const allocate = (label,size) => retirement.own(device.createBuffer({ label,size,usage:storage }));
  device.pushErrorScope('validation');
  let scopeOpen = true;
  try {
    const layout = device.createBindGroupLayout({ entries:Array.from({length:7},(_,binding) => ({
      binding,visibility:compute,buffer:{
        type:binding === 0 ? 'uniform' : [1,2,6].includes(binding) ? 'read-only-storage' : 'storage',
        minBindingSize:binding === 0 ? 32 : 16,
      },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts:[layout] });
    const module = device.createShaderModule({ code:source,label:'shared indexed geometric reconstruction' });
    const jobs = ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({ layout:pipelineLayout,compute:{module,entryPoint} });
      job.catch(() => {}); return job;
    });
    const candidate = allocate('indexed geometric candidate',capacity.candidateBytes);
    const status = allocate('indexed geometric producer status',16);
    const nodes = allocate('indexed geometric published nodes',outputBytes);
    const frozen = allocate('indexed geometric previous nodes',outputBytes);
    const validation = device.popErrorScope(); scopeOpen = false;
    const initialized = await Promise.allSettled([...jobs,validation]);
    const failed = initialized.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    if (initialized.at(-1).value) throw new Error(initialized.at(-1).value.message);
    const pipelines = initialized.slice(0,4).map(result => result.value);
    let revision = 0;
    return Object.freeze({
      get nodes() { retirement.assertLive(); return nodes; },
      get status() { retirement.assertLive(); return status; },
      queryCount, maxParticles, sourceKind:'indexed',
      reconstruct({ queries, particles, particleCount }) {
        retirement.assertLive();
        const packet = packIndexedGeometricParameters(queryCount,particleCount,stableGeometry,{bucketCount});
        if (particleCount > maxParticles) throw new RangeError('indexed particle capacity exceeded');
        const inputs = [queries,particles], sizes = [queryCount*16,Math.max(16,particleCount*16)];
        if (new Set(inputs).size !== inputs.length || inputs.some((buffer,i) => !buffer
          || !Number.isInteger(buffer.size) || buffer.size < sizes[i] || !(buffer.usage & usage.STORAGE)
          || retirement.owns(buffer))) throw new RangeError('indexed reconstruction needs distinct full external buffers');
        const uniform = device.createBuffer({ label:'immutable indexed parameters',size:32,
          usage:usage.UNIFORM,mappedAtCreation:true });
        let submitted = false, submissionScope = false;
        try {
          new Uint32Array(uniform.getMappedRange()).set(packet.words); uniform.unmap();
          device.pushErrorScope('validation'); submissionScope = true;
          const resources = [uniform,queries,particles,candidate,status,nodes,frozen];
          const group = device.createBindGroup({ layout,entries:resources.map((buffer,binding) => ({binding,resource:{buffer}})) });
          const encoder = device.createCommandEncoder({ label:'indexed geometric reconstruction' });
          encoder.copyBufferToBuffer(nodes,0,frozen,0,outputBytes);
          const lanes = [64,Math.max(1,particleCount),queryCount,outputBytes/16];
          for (let i=0;i<4;i++) {
            const pass = encoder.beginComputePass({label:ENTRIES[i]});
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0,group);
            pass.dispatchWorkgroups(Math.ceil(lanes[i]/64)); pass.end();
          }
          device.queue.submit([encoder.finish()]); submitted = true;
          retirement.submitted(uniform); revision++;
          const validation = device.popErrorScope().then(error => { if (error) throw new Error(error.message); });
          submissionScope = false;
          return Object.freeze({ nodes,status,revision,particleCount,sourceKind:'indexed',
            completion:retirement.completion(validation) });
        } catch (error) {
          if (!submitted) uniform.destroy();
          if (submissionScope) device.popErrorScope().catch(() => {});
          throw error;
        }
      },
      dispose() { return retirement.dispose(); },
    });
  } catch (error) {
    const validation = scopeOpen ? device.popErrorScope() : Promise.resolve();
    await validation.catch(() => {});
    await retirement.dispose().catch(() => {});
    throw error;
  }
}
