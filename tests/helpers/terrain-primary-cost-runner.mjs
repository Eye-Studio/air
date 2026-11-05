import{createWebGPUTerrainMeshResidency}from'../../rhi/webgpu-terrain-mesh-residency.mjs';
import{createTerrainSourcePublication}from'../../rhi/terrain-source-publication.mjs';
import{createTerrainMeshHitPass,readTerrainMeshHitOutput}from'../../rhi/terrain-mesh-hit-pass.mjs';
import{assessTerrainPrimaryAdmission}from'../../rhi/terrain-primary-admission.mjs';
const require=(v,m)=>{if(!v)throw Error(m);};
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const half=w=>{const s=w&32768?-1:1,e=w>>>10&31,m=w&1023;return e===31?(m?NaN:s*Infinity):s*(e?(1+m/1024)*2**(e-15):m*2**-24);};

/** Bounded counter-free GPU component benchmark, not presented/game FPS. */
export async function runTerrainPrimaryCost(f,globalBytes,onStatus=()=>{}){
  require(f.queryInstrumentation===false&&!/atomicAdd|queryCounts/.test(f.canonical+f.candidate),'Instrumented timing source');
  const adapter=await navigator.gpu.requestAdapter();require(adapter?.features.has('timestamp-query'),'GPU timestamps unavailable');
  const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),resources=[],errors=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.pushErrorScope('validation');
  let source,producer,encoder;
  try{
    const own=r=>{resources.push(r);return r;};
    const buffer=(data,uniform=false)=>{const b=own(device.createBuffer({size:data.byteLength,usage:(uniform?GPUBufferUsage.UNIFORM:GPUBufferUsage.STORAGE)|GPUBufferUsage.COPY_DST,mappedAtCreation:true}));new Uint8Array(b.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));b.unmap();return b;};
    const texture=(format,usage,width=f.width,height=f.height)=>own(device.createTexture({size:[width,height],format,usage}));
    const sampled=texture('rgba8unorm',GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST,1,1);
    device.queue.writeTexture({texture:sampled},new Uint8Array([94,152,79,255]),{bytesPerRow:4},[1,1]);
    const sampler=device.createSampler({magFilter:'linear',minFilter:'linear'}),U=GPUShaderStage.COMPUTE;
    const storage=new Set([1,6,7,12,16,17,18]);
    const entries=Array.from({length:19},(_,binding)=>binding===0?{binding,visibility:U,buffer:{type:'uniform'}}:
      storage.has(binding)?{binding,visibility:U,buffer:{type:'read-only-storage'}}:binding===2?{binding,visibility:U,sampler:{type:'filtering'}}:{binding,visibility:U,texture:{sampleType:'float'}});
    const sceneLayout=device.createBindGroupLayout({entries});
    const formats=['rgba32float','rgba16float','rgba16float','rgba16float'];
    const targetLayout=device.createBindGroupLayout({entries:formats.map((format,binding)=>({binding,visibility:U,storageTexture:{access:'write-only',format}}))});
    const hintLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:U,texture:{sampleType:'unfilterable-float'}},{binding:1,visibility:U,buffer:{type:'uniform',minBindingSize:16}}]});
    const compileMs={};
    async function pipeline(code,candidate){const start=performance.now(),module=device.createShaderModule({code});const info=await module.getCompilationInfo();require(!info.messages.some(m=>m.type==='error'),info.messages.map(m=>m.message).join('; '));const result=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,targetLayout,...(candidate?[hintLayout]:[])]}),compute:{module,entryPoint:'traceMain'}});compileMs[candidate?'candidate':'canonical']=performance.now()-start;return result;}
    onStatus('Compiling counter-free canonical Trace');const canonical=await pipeline(f.canonical,false);
    onStatus('Compiling counter-free candidate Trace');const candidate=await pipeline(f.candidate,true);
    const frame=buffer(Float32Array.from(f.uniforms),true),header=buffer(new Uint32Array([1,f.width,f.height,1]),true);
    const inputs=new Map([[0,frame],[1,buffer(Float32Array.from(f.spheres))],[6,buffer(Float32Array.from(f.boxes))],[7,buffer(new Float32Array(4))],
      [12,buffer(new Float32Array(12))],[16,buffer(Float32Array.from(f.terrain))],[17,buffer(new Float32Array(32))],[18,buffer(new Float32Array(globalBytes))]]);
    const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:entries.map(({binding})=>({binding,resource:inputs.has(binding)?{buffer:inputs.get(binding)}:binding===2?sampler:sampled.createView()}))});
    const targets=formats.map(format=>texture(format,GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC));
    const targetGroup=device.createBindGroup({layout:targetLayout,entries:targets.map((t,binding)=>({binding,resource:t.createView()}))});
    const patch=f.patch;patch.mesh.positions=Float64Array.from(patch.mesh.positions);patch.mesh.indices=Uint32Array.from(patch.mesh.indices);
    source=createTerrainSourcePublication({owner:createWebGPUTerrainMeshResidency({device,maxBytes:32*1024*1024})});
    const initial=source.prepare(patch);initial.commit();initial.dispose();
    onStatus('Compiling analytic terrain producer');producer=await createTerrainMeshHitPass({device,wgsl:f.hitWGSL,cameraByteLength:f.cameraByteLength,maxBytes:32*1024*1024});
    f.projectionOptions.far=Infinity;
    const admission=assessTerrainPrimaryAdmission({projectionOptions:f.projectionOptions,meshMetadata:source.stats().active,scenePatch:patch});require(admission.accepted,admission.reason);
    const queries=own(device.createQuerySet({type:'timestamp',count:3}));
    const resolve=own(device.createBuffer({size:24,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}));
    const times=own(device.createBuffer({size:24,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
    const makeReadbacks=()=>targets.map((t,i)=>{const row=f.width*(i===0?16:8),stride=Math.ceil(row/256)*256;
      return{buffer:own(device.createBuffer({size:stride*f.height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})),row,stride};});
    async function run(isCandidate,capture=false){
      encoder=device.createCommandEncoder();const encodeStart=performance.now();
      let book=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:0}});book.end();
      let group;
      if(isCandidate){const publication=producer.encode(encoder,source,{projectionOptions:f.projectionOptions,cameraUniforms:Float32Array.from(f.cameraUniforms)});
        const hit=readTerrainMeshHitOutput(publication,{device,encoder});group=device.createBindGroup({layout:hintLayout,entries:[{binding:0,resource:hit.view},{binding:1,resource:{buffer:header}}]});}
      book=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:2}});book.end();
      const compute=encoder.beginComputePass({timestampWrites:{querySet:queries,endOfPassWriteIndex:1}});
      compute.setPipeline(isCandidate?candidate:canonical);compute.setBindGroup(0,sceneGroup);compute.setBindGroup(1,targetGroup);if(group)compute.setBindGroup(2,group);
      compute.dispatchWorkgroups(Math.ceil(f.width/8),Math.ceil(f.height/8));compute.end();
      encoder.resolveQuerySet(queries,0,3,resolve,0);encoder.copyBufferToBuffer(resolve,0,times,0,24);
      const readbacks=capture?makeReadbacks():null;
      if(readbacks)for(let i=0;i<4;i++)encoder.copyTextureToBuffer({texture:targets[i]},{buffer:readbacks[i].buffer,bytesPerRow:readbacks[i].stride,rowsPerImage:f.height},[f.width,f.height]);
      const command=encoder.finish(),cpuEncodeMs=performance.now()-encodeStart;device.queue.submit([command]);const submitted=encoder;encoder=null;
      if(isCandidate)await producer.submitted(submitted);else await device.queue.onSubmittedWorkDone();
      await source.whenIdle();await times.mapAsync(GPUMapMode.READ);const timestamps=Array.from(new BigUint64Array(times.getMappedRange()),String);times.unmap();
      const total=Number(BigInt(timestamps[1])-BigInt(timestamps[0]))/1e6,prepass=Number(BigInt(timestamps[2])-BigInt(timestamps[0]))/1e6;
      require(Number.isFinite(total)&&total>0&&prepass>=0&&prepass<=total,'Invalid GPU timestamp order');
      const result={candidate:isCandidate,timestamps,totalMs:total,prepassMs:prepass,traceMs:total-prepass,cpuEncodeMs};
      if(readbacks){result.banks=[];for(const r of readbacks){await r.buffer.mapAsync(GPUMapMode.READ);const mapped=new Uint8Array(r.buffer.getMappedRange()),packed=new Uint8Array(r.row*f.height);
        for(let y=0;y<f.height;y++)packed.set(mapped.subarray(y*r.stride,y*r.stride+r.row),y*r.row);r.buffer.unmap();result.banks.push({sha256:await sha(packed),words:Array.from(new Uint32Array(packed.buffer))});}}
      return result;
    }
    const scenarios=[];
    for(const mode of['ground','objects']){
      const uniforms=Float32Array.from(f.uniforms);if(mode==='objects'){uniforms[f.fields.indexOf('params0')*4+3]=1;uniforms[f.fields.indexOf('lightColor')*4+3]=1;}device.queue.writeBuffer(frame,0,uniforms);
      onStatus('Quality readback: '+mode);const quality=[await run(false,true),await run(true,true)];
      const decode=banks=>banks.map((bank,i)=>{const words=Uint32Array.from(bank.words);return i===0?new Float32Array(words.buffer):Float32Array.from(new Uint16Array(words.buffer),half);});
      const[a,b]=quality.map(q=>decode(q.banks));let mismatches=0,maxDistanceError=0,maxNormalError=0,maxColorError=0,firstMismatch=null;
      for(let at=0;at<f.width*f.height*4;at+=4){const distance=Math.abs(a[0][at+3]-b[0][at+3]),normal=Math.hypot(...[0,1,2].map(k=>a[0][at+k]-b[0][at+k])),color=Math.max(...[0,1,2].map(k=>Math.abs(a[1][at+k]-b[1][at+k])));
        maxDistanceError=Math.max(maxDistanceError,distance);maxNormalError=Math.max(maxNormalError,normal);maxColorError=Math.max(maxColorError,color);
        const failed=!Number.isFinite(distance+normal+color)||distance>1e-4||normal>2e-4||color>.002||a[2][at+2]!==b[2][at+2]||a[2][at+3]!==b[2][at+3];mismatches+=Number(failed);
        if(failed&&!firstMismatch)firstMismatch={pixel:at/4,distance,normal,color,baseline:a.map(bank=>Array.from(bank.slice(at,at+4))),candidate:b.map(bank=>Array.from(bank.slice(at,at+4)))};}
      // Whole-image comparison is above. Retain hashes and first failing values,
      // not hundreds of MB of JSON words that would stall the QA browser.
      const qualityReceipt=quality.map(({banks,...rest})=>({...rest,banks:banks.map(bank=>({sha256:bank.sha256,wordCount:bank.words.length}))}));
      for(let i=0;i<6;i++)await run(i%2===1);
      const samples=[];
      for(let pair=0;pair<21;pair++){onStatus(`Timing ${mode}: pair ${pair+1}/21`);for(const isCandidate of(pair%2?[true,false]:[false,true]))samples.push({...await run(isCandidate),pair});}
      scenarios.push({mode,quality:qualityReceipt,mismatches,maxDistanceError,maxNormalError,maxColorError,firstMismatch,samples});
    }
    const validation=await device.popErrorScope();require(!validation,validation?.message);require(!errors.length,errors.join('; '));
    const poolStats=producer.stats(),meshStats=source.stats();producer.dispose();source.dispose();await producer.whenIdle();await source.whenIdle();
    return{measurementCompleted:true,adapter:{vendor:adapter.info?.vendor,architecture:adapter.info?.architecture},width:f.width,height:f.height,triangles:meshStats.active?.triangleCount,
      compileMs,scenarios,poolStats,meshStats:{allocations:meshStats.allocations,bytes:meshStats.bytes},finalBytes:{producer:producer.stats().bytes,mesh:source.stats().bytes},errors,
      protocol:{samplesPerArm:21,warmupSubmissions:6,order:'alternating-pairs',includesProducer:true,timestampUnit:'nanoseconds',minimumGain:.05,minimumPositivePairs:17,p95RatioLimit:1.05},
      queryInstrumentation:false,ordinarySceneAccepted:false,performanceAccepted:false};
  }finally{try{if(encoder)producer?.abort(encoder);producer?.dispose();source?.dispose();}catch{}for(const r of resources)r.destroy();device.destroy();}
}
