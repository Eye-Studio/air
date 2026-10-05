import { packLiquidGeometricParameters } from '../engine/water/geometric-field.mjs';
import { packLiquidSparseParameters } from './liquid-sparse-support-gpu.mjs';
import { validateLiquidRenderCounts, snapshotLiquidRenderCount } from './liquid-render-counts.mjs';

const ENTRIES = Object.freeze(['clearSparseGeometricField', 'prepareSparseGeometricField',
  'reconstructSparseGeometricField', 'validateSparseGeometricField', 'publishSparseGeometricField']);
const USAGE = Object.freeze({COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128});

export function packSparseGeometricParameters(options, count) {
  const { referenceCapacity, tileCapacity, nodeCapacity, pitch, tileCells, geometry,
    maxTotalVisits = 100000000 } = options;
  packLiquidSparseParameters({count,referenceCapacity,tileCapacity,pitch,
    supportRadius:geometry?.influenceM,tileCells});
  packLiquidGeometricParameters(1,count,geometry);
  if (!Number.isInteger(nodeCapacity) || nodeCapacity < 1 || nodeCapacity > 1048576
    || !Number.isInteger(maxTotalVisits) || maxTotalVisits < 1 || maxTotalVisits > 1000000000) {
    throw new RangeError('invalid sparse geometric node/work capacity');
  }
  const words=new Uint32Array(12),floats=new Float32Array(words.buffer);
  words.set([count,referenceCapacity,tileCapacity,nodeCapacity]);
  floats.set([pitch,geometry.influenceM,geometry.radiusM,tileCells],4);
  if(options.renderTags!==undefined&&typeof options.renderTags!=='boolean')throw TypeError('renderTags must be boolean');
  words.set([geometry.maxVisits,maxTotalVisits,32+tileCapacity*4+nodeCapacity*4,Number(options.renderTags===true)],8);
  return words;
}
function destroy(buffer){try{buffer?.destroy();}catch{/* partial cleanup */}}

/** GPU raw geometric candidate with matching topology and pose.
 * Caller serializes scratch use and fences uniform retirement and destruction.
 */
export async function createSparseGeometricGpu(device,source,options={}) {
  const parameters=Object.freeze({referenceCapacity:options.referenceCapacity??8192,
    tileCapacity:options.tileCapacity??2048,nodeCapacity:options.nodeCapacity??1048576,
    pitch:options.pitch,tileCells:options.tileCells??8,
    geometry:Object.freeze({...options.geometry}),maxTotalVisits:options.maxTotalVisits??100000000,
    renderTags:options.renderTags??false});
  const packet=packSparseGeometricParameters(parameters,0),byteLength=packet[10]*4;
  if(typeof source!=='string'||!source.trim())throw new TypeError('assembled sparse geometric WGSL required');
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const compute=options.shaderStageCompute??globalThis.GPUShaderStage?.COMPUTE??4;
  const owned=[];
  const alloc=(label,size)=>{
    const b=device.createBuffer({label,size,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});owned.push(b);return b;
  };
  device.pushErrorScope('validation');let scopeDepth=1;
  try {
    device.pushErrorScope('out-of-memory');scopeDepth++;
    const layout=device.createBindGroupLayout({entries:Array.from({length:9},(_,binding)=>({
      binding,visibility:compute,buffer:{type:binding===0?'uniform':
        [1,2,3,7,8].includes(binding)?'read-only-storage':'storage',minBindingSize:binding===0?48:binding===8?48:16}}))});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const module=device.createShaderModule({code:source,label:'shared sparse geometric core'});
    const jobs=ENTRIES.map(entryPoint=>{
      const job=device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint},label:entryPoint});
      job.catch(()=>{});return job;
    });
    const candidate=alloc('sparse geometric candidate',byteLength),status=alloc('sparse geometric status',16),
      published=alloc('sparse geometric publication',byteLength),frozen=alloc('sparse geometric frozen',byteLength);
    const allocation=device.popErrorScope();scopeDepth--;
    const validation=device.popErrorScope();scopeDepth--;
    const settled=await Promise.allSettled([...jobs,allocation,validation]);
    const failed=settled.find(r=>r.status==='rejected');if(failed)throw failed.reason;
    for(const result of settled.slice(ENTRIES.length))if(result.value)throw Error(result.value.message);
    const pipelines=settled.slice(0,ENTRIES.length).map(r=>r.value);
    let dead=false;
    return Object.freeze({parameters,byteLength,
      get field(){if(dead)throw Error('sparse geometric owner destroyed');return published;},
      get status(){if(dead)throw Error('sparse geometric owner destroyed');return status;},
      encode(encoder,{positions,plan,planStatus,planParameters,vessel,count,counts}={}) {
        if(dead)throw Error('sparse geometric owner destroyed');
        const words=packSparseGeometricParameters(parameters,count);
        // CSR references start after the planner's fixed-capacity tile region.
        // Buffer length alone cannot establish that layout or metric identity.
        const topology=packLiquidSparseParameters({...planParameters,count});
        if(planParameters?.planarFilm===true||topology[1]!==words[1]||topology[2]!==words[2]||topology[4]!==words[4]
          ||topology[5]!==words[5]||topology[6]!==words[7]){
          throw new RangeError('sparse geometric planner ABI mismatch');
        }
        const input=[positions,plan,planStatus,vessel];
        const sizes=[Math.max(16,count*16),(8+parameters.tileCapacity*4+parameters.referenceCapacity)*4,16,48];
        if(new Set(input).size!==input.length||input.some((b,i)=>!b||!Number.isInteger(b.size)
          ||b.size<sizes[i]||!(b.usage&usage.STORAGE)||owned.includes(b))) {
          throw new RangeError('sparse geometry requires distinct external particles/plan/status/vessel');
        }
        const dynamicCount=validateLiquidRenderCounts(counts,usage,[...input,...owned]);
        if(dynamicCount&&parameters.renderTags)throw RangeError('GPU compact bulk counts cannot use render tags');
        if(!encoder?.copyBufferToBuffer||!encoder?.beginComputePass)throw new TypeError('command encoder required');
        const uniform=device.createBuffer({size:48,usage:usage.UNIFORM|(dynamicCount?usage.COPY_DST:0),mappedAtCreation:true,label:'sealed sparse geometry parameters'});
        try {
          new Uint32Array(uniform.getMappedRange()).set(words);uniform.unmap();
          const buffers=[uniform,positions,plan,planStatus,candidate,status,published,frozen,vessel];
          const bindingSizes=[48,sizes[0],sizes[1],16,byteLength,16,byteLength,byteLength,48];
          const group=device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({
            binding,resource:{buffer,size:bindingSizes[binding]}}))});
          if(dynamicCount)snapshotLiquidRenderCount(encoder,counts,uniform);
          encoder.copyBufferToBuffer(published,0,frozen,0,byteLength);
          const lanes=[words[10]/4,1,parameters.nodeCapacity,1,words[10]/4];
          ENTRIES.forEach((entry,i)=>{
            const pass=encoder.beginComputePass({label:`sparse-${entry}`});
            pass.setPipeline(pipelines[i]);pass.setBindGroup(0,group);
            pass.dispatchWorkgroups(i===1||i===3?1:Math.ceil(lanes[i]/64));pass.end();
          });
          return Object.freeze({field:published,status,uniforms:Object.freeze([uniform])});
        }catch(error){destroy(uniform);throw error;}
      },
      destroy(){if(dead)return;dead=true;owned.forEach(destroy);},
    });
  }catch(error){while(scopeDepth>0){scopeDepth--;try{await device.popErrorScope();}catch{/* original failure */}}owned.forEach(destroy);throw error;}
}
