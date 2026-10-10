import { assertCharacterPoseConsumer } from './character-pose-pass.mjs';
import { createGpuBufferRetirementOwner } from './gpu-buffer-retirement.mjs';
import { isOwnedCharacterGpuGeometryMetadata, packCharacterGpuGeometryParams,
  characterGpuGeometryAdmissionSeed, validateCharacterGpuGeometryDispatch } from '../engine/character/gpu-geometry-packet.mjs';

const USAGE = {COPY_SRC:4,COPY_DST:8,VERTEX:32,UNIFORM:64,STORAGE:128,INDIRECT:256};
const livePublications = new WeakSet();
const fail = message => { throw Error(`character geometry pass ${message}`); };

/** Optional owner: real pose outputs -> raster/refit -> GPU-gated indirect draw.
 * Caller owns pose pins and discard/submit; no queue.submit/mapAsync in this owner.
 */
export async function createCharacterGeometryPass(device, {
  source, consumerSource, maxSlots = 3, maxStaticPackets = 8,
} = {}) {
  if (!device?.queue || typeof device.createComputePipelineAsync !== 'function') fail('device');
  if (typeof source !== 'string' || !source.length || typeof consumerSource !== 'string' || !consumerSource.length) fail('shader source');
  for (const [value,max] of [[maxSlots,16],[maxStaticPackets,256]]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > max) fail('owner bounds');
  }
  const usage = globalThis.GPUBufferUsage ?? USAGE;
  const compute = globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const limits = device.limits ?? {};
  const maxStorage = limits.maxStorageBufferBindingSize ?? 134217728;
  const maxBuffer = limits.maxBufferSize ?? 268435456;
  const maxDim = limits.maxComputeWorkgroupsPerDimension ?? 65535;
  if ((limits.maxStorageBuffersPerShaderStage ?? 8) < 8 ||
      (limits.maxUniformBufferBindingSize ?? 65536) < 32 || maxStorage < 32 || maxBuffer < 32) fail('adapter limits');
  let bgl, gateBgl, pipelines;
  device.pushErrorScope('validation');
  try {
    bgl = device.createBindGroupLayout({entries:Array.from({length:9},(_,binding)=>({
      binding,visibility:compute,buffer:{type:binding===4?'uniform':binding<4||binding===8?'read-only-storage':'storage'},
    }))});
    gateBgl = device.createBindGroupLayout({entries:[
      {binding:0,visibility:compute,buffer:{type:'uniform',minBindingSize:16}},
      {binding:1,visibility:compute,buffer:{type:'read-only-storage',minBindingSize:16}},
      {binding:2,visibility:compute,buffer:{type:'storage',minBindingSize:20}},
    ]});
    const compiled = [];
    for (const code of [source,consumerSource]) {
      const module = device.createShaderModule({code});
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(m=>m.type==='error');
      if (errors.length) fail(errors.map(m=>m.message).join('; '));
      compiled.push(module);
    }
    pipelines = [];
    for (const [i,entryPoint] of ['characterGeometryPack','characterGeometryFinalize','characterGeometryDrawGate'].entries()) {
      const layout = device.createPipelineLayout({bindGroupLayouts:[i===2?gateBgl:bgl]});
      pipelines.push(await device.createComputePipelineAsync({layout,compute:{module:compiled[i===2?1:0],entryPoint}}));
    }
  } finally {
    const error = await device.popErrorScope();
    if (error) fail(`pipeline validation: ${error.message}`);
  }
  const retirement = createGpuBufferRetirementOwner(device);
  const slots = [], staticCache = new WeakMap(), records = new WeakMap(), encoders = new WeakSet();
  let resident = 0, inFlight = null, busy = false, closing = false, lost = false;
  const invalidate = () => { for (const s of slots) if (s.publication) livePublications.delete(s.publication); };
  device.lost.then(()=>{lost=true;closing=true;inFlight=null;invalidate();},()=>{});
  const assertOpen = () => {
    if (closing || lost || busy || retirement.failure) fail('closed/busy/retirement failure');
  };
  const alloc = (label,size,flags) => {
    if (!Number.isSafeInteger(size) || size < 4 || size > maxBuffer ||
        ((flags & usage.STORAGE) && size > maxStorage)) fail('allocation limits');
    return retirement.register(device.createBuffer({label,size,usage:flags}));
  };
  const group = (layout,buffers) => device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});

  function encode(encoder, {current,previous=null,metadata,indexCount,motionValid=false} = {}) {
    assertOpen();
    if (inFlight || encoders.has(encoder)) fail('unsubmitted/duplicate encoder');
    if (!encoder?.beginComputePass || !encoder.copyBufferToBuffer) fail('encoder');
    if (!isOwnedCharacterGpuGeometryMetadata(metadata)) fail('owned metadata');
    if (!Number.isInteger(indexCount) || indexCount < 3 || indexCount > 0xffffffff || indexCount % 3) fail('triangle indexCount');
    if (typeof motionValid !== 'boolean') fail('motionValid boolean');
    assertCharacterPoseConsumer(current,device,encoder);
    if (motionValid) assertCharacterPoseConsumer(previous,device,encoder,{previous:true});
    const n = current.counts.vertexCount, capacity = current.counts.vertexCapacity;
    if (metadata.fullCount !== n || metadata.sourceCapacity !== capacity ||
        (motionValid && (previous.counts.vertexCount !== n || previous.counts.vertexCapacity < capacity))) fail('pose/metadata counts');
    const params = packCharacterGpuGeometryParams({revision:current.revision,fullCount:n,
      compactCount:metadata.compactCount,sourceCapacity:capacity,supportGroupCount:current.counts.groupCount,
      currentEpoch:current.poseEpoch,previousEpoch:motionValid?previous.poseEpoch:current.poseEpoch,motionValid});
    validateCharacterGpuGeometryDispatch(metadata,params,{currentFloatCapacity:current.poseBuffer.size/4,
      previousFloatCapacity:(motionValid?previous:current).poseBuffer.size/4,
      supportFloatCapacity:current.supportBuffer.size/4,rasterFloatCapacity:metadata.rasterFloatCount,
      refitFloatCapacity:metadata.refitFloatCount,admissionWordCapacity:4,maxWorkgroupsPerDimension:maxDim});
    for (const bytes of [metadata.byteLength,metadata.rasterByteLength,metadata.refitByteLength]) {
      if (bytes > maxStorage || bytes > maxBuffer) fail('storage limits');
    }
    if (!staticCache.has(metadata) && resident >= maxStaticPackets) fail('static residency exhausted');
    let slot = slots.find(s=>!s.publication);
    if (!slot && slots.length >= maxSlots) fail('slots exhausted');
    busy = true; inFlight = encoder; encoders.add(encoder);
    try {
      if (!slot) {slot={publication:null,buffers:null,rasterSize:0,refitSize:0};slots.push(slot);}
      if (!slot.buffers || slot.rasterSize < metadata.rasterByteLength || slot.refitSize < metadata.refitByteLength) {
        const rasterSize = Math.max(slot.rasterSize,metadata.rasterByteLength), refitSize = Math.max(slot.refitSize,metadata.refitByteLength);
        const st = usage.STORAGE|usage.COPY_SRC|usage.COPY_DST;
        const buffers = {
          raster:alloc('character-geometry-raster',rasterSize,st|usage.VERTEX),
          refit:alloc('character-geometry-refit',refitSize,st),
          admission:alloc('character-geometry-admission',16,st),
          indirect:alloc('character-geometry-indirect',20,st|usage.INDIRECT),
          params:alloc('character-geometry-params',32,usage.UNIFORM|usage.COPY_DST),
          gate:alloc('character-geometry-gate-params',16,usage.UNIFORM|usage.COPY_DST),
        };
        if (slot.buffers) retirement.retire(Object.values(slot.buffers));
        slot.buffers=buffers;slot.rasterSize=rasterSize;slot.refitSize=refitSize;
      }
      let staticBuffer = staticCache.get(metadata);
      if (!staticBuffer) {
        staticBuffer=alloc('character-geometry-static',metadata.byteLength,usage.STORAGE|usage.COPY_DST);
        device.queue.writeBuffer(staticBuffer,0,metadata.storage);
        staticCache.set(metadata,staticBuffer);resident++;
      }
      const b=slot.buffers;
      device.queue.writeBuffer(b.params,0,params.params);
      device.queue.writeBuffer(b.gate,0,Uint32Array.of(indexCount,n,current.poseEpoch,0));
      device.queue.writeBuffer(b.admission,0,characterGpuGeometryAdmissionSeed(current.poseEpoch));
      device.queue.writeBuffer(b.indirect,0,new Uint32Array(5));
      const packGroup=group(bgl,[current.poseBuffer,(motionValid?previous:current).poseBuffer,
        staticBuffer,current.supportBuffer,b.params,b.raster,b.refit,b.admission,(motionValid?previous:current).supportBuffer]);
      const gateGroup=group(gateBgl,[b.gate,b.admission,b.indirect]);
      for(let i=0;i<3;i++) {
        const pass=encoder.beginComputePass({label:['character-geometry-pack','character-geometry-finalize','character-geometry-draw-gate'][i]});
        try {pass.setPipeline(pipelines[i]);pass.setBindGroup(0,i===2?gateGroup:packGroup);
          pass.dispatchWorkgroups(i===0?params.packGroupCount:1);} finally {pass.end();}
      }
      const publication=Object.freeze({rasterBuffer:b.raster,refitBuffer:b.refit,admissionBuffer:b.admission,
        indirectBuffer:b.indirect,poseEpoch:current.poseEpoch,motionValid,indexCount,
        vertexCount:metadata.compactCount,sourceVertexCount:n,metadata});
      records.set(publication,{encoder,slot,current,previous:motionValid?previous:current,submitted:false});
      slot.publication=publication;livePublications.add(publication);return publication;
    } catch(error) {closing=true;inFlight=null;invalidate();throw error;}
    finally {busy=false;}
  }

  function consumerRecord(encoder,publication) {
    assertOpen();
    const record=records.get(publication);
    if (!livePublications.has(publication) || !record || record.encoder !== encoder ||
        inFlight !== encoder || record.submitted) fail('raster publication/encoder');
    assertCharacterPoseConsumer(record.current,device,encoder);
    if (publication.motionValid) assertCharacterPoseConsumer(record.previous,device,encoder,{previous:true});
    return record;
  }

  function validateRefit(encoder,publication,shape) {
    consumerRecord(encoder,publication);
    if (shape?.vertexCount !== publication.sourceVertexCount || shape.indexCount !== publication.indexCount) fail('refit shape/counts');
    return {poseBuffer:publication.refitBuffer,admissionBuffer:publication.admissionBuffer,poseEpoch:publication.poseEpoch};
  }

  function prepareRefit(encoder,publication,shape,uniforms) {
    const binding=validateRefit(encoder,publication,shape),record=consumerRecord(encoder,publication);
    if (!Array.isArray(uniforms) || !uniforms.length || uniforms.some(b=>!b || b.size<96 || !(b.usage&usage.COPY_DST))) fail('refit uniforms');
    try {
      for (const uniform of uniforms) encoder.copyBufferToBuffer(record.current.supportBuffer,record.current.modelByteOffset,uniform,0,64);
    } catch(error) {closing=true;inFlight=null;invalidate();throw error;}
    return binding;
  }

  function prepareRaster(encoder,publication,uniformBuffer,mesh) {
    const record=consumerRecord(encoder,publication);
    if (mesh?.metadata !== publication.metadata || mesh.indexCount !== publication.indexCount ||
        mesh.vertexCount !== publication.vertexCount || mesh.sourceVertexCount !== publication.sourceVertexCount) fail('raster mesh identity/counts');
    if (!uniformBuffer || uniformBuffer.size < 512 || !(uniformBuffer.usage & usage.COPY_DST)) fail('raster uniform');
    try {
      encoder.copyBufferToBuffer(record.current.supportBuffer,record.current.modelByteOffset,uniformBuffer,64,64);
      encoder.copyBufferToBuffer(record.previous.supportBuffer,record.previous.modelByteOffset,uniformBuffer,384,64);
    } catch(error) {
      // A partly encoded consumer cannot be recovered into a valid frame.
      closing=true;inFlight=null;invalidate();throw error;
    }
    return {rasterBuffer:publication.rasterBuffer,indirectBuffer:publication.indirectBuffer};
  }

  function afterSubmit(encoder) {
    assertOpen();if(inFlight!==encoder)fail('submission owner');
    const slot=slots.find(s=>s.publication && records.get(s.publication).encoder===encoder);
    if(!slot)fail('submission publication');records.get(slot.publication).submitted=true;inFlight=null;
  }
  function release(publication) {
    assertOpen();const record=records.get(publication);
    if(!livePublications.has(publication) || !record?.submitted)fail('stale/unsubmitted release');
    livePublications.delete(publication);record.slot.publication=null;
  }
  function abort(encoder) {
    if(busy || inFlight!==encoder)fail('abort owner');
    inFlight=null;closing=true;invalidate();
  }
  function retireStatic(metadata) {
    assertOpen();if(inFlight)fail('static retirement while unsubmitted');
    const buffer=staticCache.get(metadata);if(!buffer)fail('static not resident');
    retirement.assertCanRetire();staticCache.delete(metadata);resident--;return retirement.retire([buffer]);
  }
  function dispose() {
    if(busy || inFlight)fail('outstanding encoder');closing=true;invalidate();
    return retirement.dispose().then(()=>{resident=0;});
  }
  return Object.freeze({encode,prepareRaster,validateRefit,prepareRefit,afterSubmit,release,abort,retireStatic,dispose,
    get resourceState(){return {owned:retirement.ownedBufferCount,live:retirement.liveBufferCount,
      pending:retirement.pendingBatchCount,staticResident:resident,failure:retirement.failure};}});
}

export function isCharacterGeometryPublication(value) {return livePublications.has(value);}
