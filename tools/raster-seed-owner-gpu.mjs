import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {buildSeededPrimaryFixture} from './helpers/seeded-primary-fixture.mjs';
import {createRasterSeedPrimaryPass} from '../rhi/raster-seed-primary-pass.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {buildViewLodRayFixture} from './helpers/view-lod-ray-fixture.mjs';
import {rasterFrame} from './view-lod-raster-gpu.mjs';
import {createRebasedStaticSurface} from '../rhi/rebased-static-surface.mjs';
import {RAY_ALIGNED_TRIANGLE_CANDIDATE} from './helpers/ray-aligned-triangle-candidate.mjs';
import {checkRasterSeedTerrain} from './helpers/raster-seed-terrain-result.mjs';
import {createSeededPassAttribution} from './helpers/seeded-pass-attribution.mjs';
import {createSeededFallbackBands} from './helpers/seeded-fallback-bands.mjs';
import {createSeededRootWork} from './helpers/seeded-root-work.mjs';
import {createOpaqueActorBoundDevice} from './candidates/opaque-actor-trace-bound.mjs';
import {withCachedOpaqueActorBound} from './candidates/cached-opaque-actor-bound.mjs';

async function run(dawn,out,mode){
  await mkdir(out);const f=await buildSeededPrimaryFixture(),window={};
  const actorCached=mode==='actor-cached',actorBound=mode==='actor-bound'||mode==='actor-timing'||actorCached,work=mode==='work'||mode==='actor-bound'||mode==='stagnation',bands=mode==='bands',attribution=mode==='attribution'||bands||mode==='actor-timing'||actorCached,timingRecords=[];
  const terrain=['terrain','frustum','attribution','bands','work','stagnation','actor-bound','actor-timing','actor-cached'].includes(mode)?await buildViewLodRayFixture({errorPolicy:mode==='terrain'?'projected':'frustum'}):null;
  const width=terrain?.metadata.view.width??4,height=terrain?.metadata.view.height??2;
  const stride=Math.ceil(width*16/256)*256,planeBytes=stride*height;
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector,source=selector.selectStageModuleSource(f.canonicalSource,'traceMain');
  const passObserver=work?createSeededRootWork({width,height,selector,stagnation:mode==='stagnation'}):bands?createSeededFallbackBands({height}):attribution?createSeededPassAttribution():null;
  const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  await save('canonical.wgsl',source);
  const u=terrain?new Float32Array(Uint8Array.from(terrain.uniforms).buffer):new Float32Array(124);
  if(terrain){const v=terrain.metadata.view;u.set([width,height,0,0]);u[7]=v.fov;u[10]=0;u[107]=0;
    // This terrain-only fixture supplies no authored object buffers.
    for(const at of [27,31,88,90,98])u[at]=0;
    u.set(v.forward,72);u.set(v.right,76);u.set(v.up,80);
    await save('field.bin',terrain.field);await save('terrain-metadata.json',terrain.metadata);
    for(const k of ['positions','normals','uvs','indices'])await save(k+'.bin',terrain.tile.mesh[k]);
  }else{u.set([4,2,0,0]);u[7]=70;u[57]=-6371000;u[89]=6371000;
    u.set([0,0,1],72);u.set([1,0,0],76);u.set([0,1,0],80);}
  await save('uniforms.bin',u);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);const errors=[];let report;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    if(attribution)assert.ok(adapter.features.has('timestamp-query'),'Hardware timestamps required for attribution');
    const native=await adapter.requestDevice(attribution?{requiredFeatures:['timestamp-query']}:{});
    const candidate=actorBound?createOpaqueActorBoundDevice(native,selector,actorCached?withCachedOpaqueActorBound:undefined):null;
    const device=passObserver?passObserver.wrap(candidate?.device??native):native,owned=[];let owner,surface,closing=false,pendingSurface=null;
    const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const own=r=>(owned.push(r),r);
    const upload=(data,usage)=>{const b=own(device.createBuffer({size:data.byteLength,usage:usage|8}));device.queue.writeBuffer(b,0,data);return b;};
    device.pushErrorScope('validation');
    try{
      const declarations=[...source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+(\w+)\s*:\s*([^;]+);/g)];
      const sceneEntries=[],sceneResources=[];
      for(const d of declarations.filter(d=>d[1]==='0')){
        const binding=Number(d[2]);let resource,entry={binding,visibility:4};
        if(d[3]){entry.buffer={type:d[3]==='uniform'?'uniform':'read-only-storage'};
          resource={buffer:upload(d[3]==='uniform'?u:d[4]==='globalRelief'&&terrain?terrain.field:new Uint8Array(1024*1024),d[3]==='uniform'?64:128)};
        }else if(d[5]==='sampler'){entry.sampler={type:'filtering'};resource=device.createSampler();}
        else{entry.texture={sampleType:'float'};const t=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:6}));
          device.queue.writeTexture({texture:t},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]);resource=t.createView();}
        sceneEntries.push(entry);sceneResources.push({binding,resource});
      }
      const formats=['rgba32float','rgba16float','rgba16float','rgba16float'];
      const sceneLayout=device.createBindGroupLayout({entries:sceneEntries});
      const primaryLayout=device.createBindGroupLayout({entries:formats.map((format,binding)=>({binding,visibility:4,storageTexture:{access:'write-only',format}}))});
      const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:sceneResources});
      const textures=formats.map(format=>own(device.createTexture({size:[width,height],format,usage:9})));
      const primaryGroup=device.createBindGroup({layout:primaryLayout,entries:textures.map((t,binding)=>({binding,resource:t.createView()}))});
      const canonical=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,primaryLayout]}),
        compute:{module:device.createShaderModule({code:source}),entryPoint:'traceMain'}});
      owner=await createRasterSeedPrimaryPass({device,source:f.canonicalSource,selector,sceneBindGroupLayout:sceneLayout,primaryBindGroupLayout:primaryLayout,targetWidth:width,targetHeight:height});
      if(work)await save('root-work.wgsl',candidate?.source??passObserver.source);
      if(actorBound)await save('candidate-source.mjs',await readFile(new URL('./candidates/opaque-actor-trace-bound.mjs',import.meta.url),'utf8'));
      if(actorBound&&!work)await save('actor-trace.wgsl',candidate.source);
      if(actorCached)await save('cached-candidate-source.mjs',await readFile(new URL('./candidates/cached-opaque-actor-bound.mjs',import.meta.url),'utf8'));
      if(bands){for(const r of passObserver.snapshot())await save(r.label+'.wgsl',r.source);
        await save('fallback-bands.json',passObserver.snapshot().map(({source,...r})=>r));}
      let words,sceneHitView;
      if(terrain){
        words=await rasterFrame(terrain);await save('raster-frame.bin',words);
        const map=own(device.createTexture({size:[1,1],format:'rgba8unorm-srgb',usage:6}));
        device.queue.writeTexture({texture:map},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]);
        surface=await createRebasedStaticSurface(device,{geometry:{meshes:[{...terrain.tile.mesh,materialIndex:0}],...terrain.tile.frame,queryOrigin:terrain.tile.frame.anchor},
          materials:[{colorView:map.createView(),sampler:device.createSampler()}],triangleSource:RAY_ALIGNED_TRIANGLE_CANDIDATE,
          planetMaterial:true,rayPlaneDepth:true,maxRays:1,maxBatches:1});
        // Separate immutable zero-depth input: never sample the writable seed MRT.
        sceneHitView=own(device.createTexture({size:[width,height],format:'rgba32float',usage:4})).createView();
      }
      const rb=own(device.createBuffer({size:planeBytes*4,usage:9}));
      const workRead=work?own(device.createBuffer({size:width*height*4,usage:9})):null;
      const queryBytes=bands?64:32;
      const queries=attribution?own(device.createQuerySet({type:'timestamp',count:queryBytes/8})):null;
      const queryOutput=attribution?own(device.createBuffer({size:queryBytes,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})):null;
      const queryRead=attribution?own(device.createBuffer({size:queryBytes,usage:9})):null;
      async function draw(name,seeded,capture=true){
        const encoder=device.createCommandEncoder(),labels=[];
        const descriptor=label=>{const i=labels.length;labels.push(label);return {label,timestampWrites:{querySet:queries,beginningOfPassWriteIndex:i*2,endOfPassWriteIndex:i*2+1}};};
        const seedEncoder=(attribution||work)&&seeded!==null?passObserver.encoder(encoder,descriptor):encoder;
        if(seeded===null){const pass=encoder.beginComputePass(attribution?descriptor('canonical-primary'):undefined);pass.setPipeline(canonical);pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,primaryGroup);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));pass.end();}
        else{owner.beginFrame();assert.equal(owner.encode({encoder:seedEncoder,sceneBindGroup:sceneGroup,primaryBindGroup:primaryGroup,
          uniforms:u,targetWidth:width,targetHeight:height,viewport:{x:0,y:0,width,height},sourceGeneration:1,targetGeneration:1,viewSlot:0,
          encodeSeed(input){if(!seeded)return;
            if(surface){surface.beginFrame();pendingSurface=seedEncoder;
              surface.encodeRaster(seedEncoder,0,{frame:words,viewport:input.viewport,clearDepth:false,
                hitView:input.hit,albedoView:input.albedo,materialView:input.material,depthView:input.depth,sceneHitView,
                primaryMaterial:{roughness:.82,reflectivity:0,emission:0}});return;}
            const values=[[.2,.3,.4,0],[0,1,0,10],[.82,0,129,-1]];
            const pass=encoder.beginRenderPass({colorAttachments:['albedo','hit','material'].map((n,i)=>({view:input[n],loadOp:'clear',storeOp:'store',clearValue:values[i]}))});pass.end();
          }}),true);}
        if(capture)textures.forEach((texture,i)=>encoder.copyTextureToBuffer({texture},{buffer:rb,offset:i*planeBytes,bytesPerRow:stride},[width,height]));
        if(work)encoder.copyBufferToBuffer(passObserver.buffer,0,workRead,0,workRead.size);
        if(attribution){encoder.resolveQuerySet(queries,0,labels.length*2,queryOutput,0);encoder.copyBufferToBuffer(queryOutput,0,queryRead,0,labels.length*16);}
        device.queue.submit([encoder.finish()]);if(seeded!==null)owner.afterSubmit(seedEncoder);
        if(pendingSurface){surface.afterSubmit(seedEncoder);pendingSurface=null;}
        if(work){await workRead.mapAsync(1);try{await save(name+'-work.bin',Buffer.from(workRead.getMappedRange().slice(0)));}finally{workRead.unmap();}}
        if(attribution){await queryRead.mapAsync(1);try{
          const data=Buffer.from(queryRead.getMappedRange());timingRecords.push({name,passes:labels.map((label,i)=>{
            const begin=data.readBigUInt64LE(i*16),end=data.readBigUInt64LE(i*16+8);assert.ok(end>=begin);return{label,begin:String(begin),end:String(end),ms:Number(end-begin)/1e6};})});
        }finally{queryRead.unmap();}}
        if(!capture)return;
        await rb.mapAsync(1);let bytes;try{bytes=Buffer.from(rb.getMappedRange().slice(0));}finally{rb.unmap();}
        await save(name+'.bin',bytes);return bytes;
      }
      const baseline=await draw('canonical',null),fallback=await draw('fallback',false),covered=await draw('covered',true);
      if(!actorBound)assert.ok(baseline.equals(fallback),'Empty seeds must preserve all four canonical G-buffers exactly');
      if(!terrain)for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const at=y*stride+x*16,t=covered.readFloatLE(at+12);assert.ok(Number.isFinite(t));
        assert.equal(covered.readFloatLE(at),0);assert.equal(covered.readFloatLE(at+4),1);
        assert.equal(covered.readFloatLE(at+8),0);assert.equal(t,10);
      }
      const terrainResult=terrain&&!actorBound?checkRasterSeedTerrain({...terrain.metadata.view,references:terrain.metadata.references,input:terrain.input},baseline,fallback,covered):null;
      if(attribution){
        for(let i=0;i<8;i++){await draw('warm-reference-'+i,null,false);await draw('warm-seeded-'+i,true,false);}
        for(let i=0;i<24;i++){await draw('reference-'+i,null,false);await draw('seeded-'+i,true,false);}
        await save('pass-timings.json',{records:timingRecords,scope:'Terrain-only primary; white textures and disabled objects. Seed dispatches separated by extra pass boundaries; not full RHI or FPS.'});
      }
      report={canonicalFallbackExact:actorBound?baseline.equals(fallback):true,...(terrain?{...terrainResult,width,height}:{coveredPixels:8}),errors,ordinaryAccepted:false,adapter:adapter.info.description};
    }finally{
      if(pendingSurface)surface.discard(pendingSurface);await surface?.dispose();
      if(owner)await owner.dispose();const error=await device.popErrorScope();if(error)errors.push(error.message);
      await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));if(work)passObserver.dispose();for(const r of owned.reverse())r.destroy();closing=true;device.destroy();await lost;
    }
  });await save('report.json',report);assert.deepEqual(errors,[]);
}
const[dawn,destination,mode='synthetic',child]=process.argv.slice(2);assert.ok(dawn&&destination);assert.ok(['synthetic','terrain','frustum','attribution','bands','work','stagnation','actor-bound','actor-timing','actor-cached'].includes(mode));
if(child==='child')await run(resolve(dawn),resolve(destination),mode);
else{const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),mode,'child'],{deadlineMs:90000,onOutput:(n,b)=>logs[n].push(b)});
  for(const[n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
