import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildPointSkyControllerProgram} from './point-sky-controller-gpu.mjs';
import {buildCurrentSkyInterpolationFixture} from './helpers/current-sky-interpolation-fixture.mjs';
import {packControlledSceneGeometry} from './helpers/controlled-scene-buffers.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {createWebGPUIndirectContinuation} from '../rhi/webgpu-indirect-continuation.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';

/** Actual dynamic-tile execution vs static single-tile graph. Controlled finite
 * G-buffers, not a primary-traced camera image or an ordinary game benchmark. */
export async function run([dawn,output]) {
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  for(const path of ['tools/indirect-continuation-owner-gpu.mjs','rhi/webgpu-indirect-continuation.mjs',
    'engine/render/indirect-continuation-plan.mjs','shaders/webgpu/indirect-sky-continuation.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url),'utf8'));
  const p=await buildPointSkyControllerProgram(),fixture=await buildCurrentSkyInterpolationFixture();
  const graph=buildIndirectSkyContinuation({...p,bodyRadius:6371000,sceneLayout:{entries:p.contracts.sceneLayout},
    indirectLayout:{entries:p.contracts.layouts.indirect},fieldLayout:{entries:[
      {binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},{binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]}});
  await save('manifest.json',graph.manifest);await save('fixture.json',fixture.metadata.surface);
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const records=[],errors=[];let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
    const owned=[],own=x=>(owned.push(x),x);
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    let closing=false,scoped=false,owner=null,encoder=null,primaryError=null;
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const buffer=(data,usage)=>{
      const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;
    };
    const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
    const uniform=data=>buffer(data,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    const compile=async request=>{
      const label=request.label??request.id;await save(label+'.wgsl',request.code);
      await save(label+'-request.json',{entryPoint:request.entryPoint,bindGroups:request.bindGroups});
      await writeFile(join(output,'progress.json'),JSON.stringify({stage:label,phase:'compile'}));
      const start=performance.now(),module=device.createShaderModule({code:request.code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const layout=request.layout??device.createPipelineLayout({bindGroupLayouts:request.bindGroups.map(g=>device.createBindGroupLayout(g))});
      const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:request.entryPoint}});
      records.push({label,ms:performance.now()-start,entryPoint:request.entryPoint});
      await writeFile(join(output,'completed.json'),JSON.stringify(records,null,2));return pipeline;
    };
    try {
      device.pushErrorScope('validation');scoped=true;
      const {scene,metadata:m}=fixture,{spheres,boxes}=packControlledSceneGeometry(scene.geometry);
      const frame=fixture.frames[3].slice(),receiver=m.surface.receivers[2],distance=Math.hypot(...receiver.position);
      frame.set(receiver.position.map(v=>v/distance),72);frame[27]=scene.geometry.spheres.length;frame[31]=scene.geometry.boxes.length;
      frame[63]=1;frame[123]=1;
      const baselineUniform=uniform(frame),resources=new Map([['scene:0',baselineUniform]]);
      for(const [binding,data] of [[1,spheres],[6,boxes],[16,scene.terrain],[18,scene.relief],
        ...[7,12,17].map(b=>[b,new Float32Array(128)])]) {
        resources.set('scene:'+binding,buffer(data,storage));await save('scene-'+binding+'.bin',data);
      }
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:dummy},new Uint8Array([90,105,65,255]),{bytesPerRow:4},[1,1]);
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
      const sceneEntries=p.contracts.sceneLayout.map(e=>{
        if(!resources.has('scene:'+e.binding))resources.set('scene:'+e.binding,e.binding===2?sampler:dummy.createView());
        const value=resources.get('scene:'+e.binding);return {binding:e.binding,resource:e.buffer?{buffer:value}:value};
      });
      const geometry={terrain:{buffer:resources.get('scene:16'),epoch:Object.freeze({})},relief:{buffer:resources.get('scene:18'),epoch:Object.freeze({})}};
      const width=65,height=3,targetWidth=133,targetHeight=65,rowBytes=Math.ceil(targetWidth*8/256)*256;
      const targets=new Map();
      for(const b of p.contracts.bindings.indirect) {
        const t=own(device.createTexture({size:[targetWidth,targetHeight],format:b===0?'rgba32float':'rgba16float',
          usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));
        targets.set(b,t);resources.set('indirect:'+b,t.createView());
      }
      const viewNames={0:'gbufHit0View',1:'gbufHit1View',2:'gbufHit2View',3:'gbufHit3View',8:'fxScratchView',9:'fxTempView'};
      const views=Object.fromEntries(Object.entries(viewNames).map(([b,k])=>[k,resources.get('indirect:'+b)]));
      const write=(b,words)=>{
        const Type=b===0?Float32Array:Uint16Array,data=new Type(targetWidth*targetHeight*4);
        for(let i=0;i<targetWidth*targetHeight;i++)data.set(words,i*4);
        device.queue.writeTexture({texture:targets.get(b)},data,{bytesPerRow:targetWidth*(b===0?16:8)},[targetWidth,targetHeight]);
      };
      write(0,[...m.surface.up,distance]);write(1,[0x3800,0x3800,0x3800,0]);write(2,[0x3c00,0,0x3c00,0xbc00]);write(3,[0,0,0,0]);
      write(8,[0,0,0,0x4740]);
      const outputPoison=buffer(new Uint16Array(rowBytes*targetHeight/2).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const read=buffer(rowBytes*targetHeight,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poisonRoots=buffer(new Uint32Array(width*height*48).fill(0x7fc0a111),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      resources.set('state',buffer(graph.manifest.state.bytes,storage));resources.set('tile',uniform(new Uint32Array([0,0,width,height,1,0,0,0])));
      resources.set('domain',uniform(new Float32Array(20)));
      const field=own(device.createTexture({size:[1,1],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING}));resources.set('field',field.createView());
      const kinds=[['view',width*height*4],['sun',width*height*48],['hit',width*height*8]];
      for(const [name,count] of kinds) {
        resources.set(name+'Queries',buffer(count*32,storage));resources.set(name+'Results',buffer(count*4,storage));
        resources.set(name+'Ready',buffer(count*4,storage));resources.set(name+'Admission',uniform(new Uint32Array([count,1,width,height])));
      }
      const baseline=[],cache=new Map();
      for(const stage of graph.stages) {
        const key=stage.code+JSON.stringify(stage.bindGroups);
        let pipeline=cache.get(key);
        if(!pipeline){pipeline=await compile({...stage,label:'baseline-'+stage.id});cache.set(key,pipeline);}
        const groups=stage.bindGroups.map((layout,g)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(g),entries:layout.entries.map(e=>{
          const value=resources.get(stage.resources[g+':'+e.binding]);assert.ok(value);
          return {binding:e.binding,resource:e.buffer?{buffer:value}:value};
        })}));baseline.push({stage,pipeline,groups});
      }
      owner=createWebGPUIndirectContinuation({device,...p,sceneLayoutDescriptor:{entries:p.contracts.sceneLayout},
        indirectLayoutDescriptor:{entries:p.contracts.layouts.indirect},bodyRadius:6371000,maxFrames:2,compile});
      await owner.prepare();
      const capture=async e=>{
        e.copyTextureToBuffer({texture:targets.get(9)},{buffer:read,bytesPerRow:rowBytes},[targetWidth,targetHeight]);
        device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();
        await read.mapAsync(GPUMapMode.READ);let bytes;
        try{bytes=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}return bytes;
      };
      const reset=e=>e.copyBufferToTexture({buffer:outputPoison,bytesPerRow:rowBytes},{texture:targets.get(9)},[targetWidth,targetHeight]);
      const encodeBaseline=e=>{
        e.clearBuffer(resources.get('state'));
        for(const [name,count] of kinds){e.clearBuffer(resources.get(name+'Ready'));e.copyBufferToBuffer(poisonRoots,0,resources.get(name+'Results'),0,count*4);}
        for(const {stage,pipeline,groups} of baseline) {
          const pass=e.beginComputePass();pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));
          pass.dispatchWorkgroups(Math.ceil((stage.id==='classify'||stage.id==='resolve'?width*height:
            stage.id==='sunRoot'?width*height*48:stage.id==='hitRoot'?width*height*8:width*height*4)/64));pass.end();
        }
      };
      const cases=[];
      for(const mode of ['no-gi','active','vertical','stereo']) {
        await writeFile(join(output,'progress.json'),JSON.stringify({stage:mode,phase:'dispatch'}));
        const viewWidth=mode==='vertical'?height:width,viewHeight=mode==='vertical'?width:height;
        const left=frame.slice(0,124);left[0]=viewWidth;left[1]=viewHeight;left[2]=2;if(mode==='no-gi')left[63]=0;
        const right=left.slice();right[2]=68;
        right.set(m.surface.up.map((v,i)=>v*Math.sin(Math.PI/12)+m.surface.north[i]*Math.cos(Math.PI/12)),40);
        if(mode==='stereo')left[2]=0;
        const frames=mode==='stereo'?[left,right]:[left];
        device.queue.writeBuffer(resources.get('tile'),0,new Uint32Array([0,0,viewWidth,viewHeight,1,0,0,0]));
        for(const [name,count] of kinds)device.queue.writeBuffer(resources.get(name+'Admission'),0,new Uint32Array([count,1,viewWidth,viewHeight]));
        let expected;
        for(const [i,f] of frames.entries()) {
          device.queue.writeBuffer(baselineUniform,0,f);
          const e=device.createCommandEncoder();if(i===0)reset(e);encodeBaseline(e);expected=await capture(e);
        }
        encoder=device.createCommandEncoder();reset(encoder);
        for(const f of frames)assert.equal(owner.encode({encoder,uniforms:f,renderOrigin:m.surface.origin,sceneEntries,geometry,views,
          width:viewWidth,height:viewHeight,targetWidth,targetHeight}),true);
        const pending=owner.status();assert.equal(pending.busySlots,frames.length);
        const savedFrames=frames.map(f=>Array.from(f));for(const f of frames)f.fill(0);
        encoder.copyTextureToBuffer({texture:targets.get(9)},{buffer:read,bytesPerRow:rowBytes},[targetWidth,targetHeight]);
        device.queue.submit([encoder.finish()]);const done=owner.afterSubmit(encoder);encoder=null;await done;
        await read.mapAsync(GPUMapMode.READ);let actual;
        try{actual=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}
        await save(mode+'-baseline.bin',expected);await save(mode+'-owner.bin',actual);await save(mode+'-frames.json',savedFrames);
        let positive=0,untouched=0;
        for(let y=0;y<targetHeight;y++)for(let x=0;x<targetWidth;x++) {
          const used=savedFrames.some(f=>x>=f[2]&&x<f[2]+f[0]&&y<f[1]);
          for(let c=0;c<4;c++) {
            const at=y*rowBytes+x*8+c*2,a=actual.readUInt16LE(at),b=expected.readUInt16LE(at);
            if(used){assert.equal(a,b,`${mode} pixel ${x},${y}/${c}`);assert.ok(Number.isFinite(decodeHalf(a)));if(c<3&&decodeHalf(a)>1e-5)positive++;}
            else {assert.ok(Number.isNaN(decodeHalf(a)));untouched++;}
          }
        }
        if(mode!=='no-gi')assert.ok(positive>0);
        assert.equal(owner.status().busySlots,0);cases.push({mode,frames:savedFrames.length,pending,positive,untouched});
      }
      const before=owner.status();await owner.dispose();const after=owner.status();owner=null;
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={passed:true,cases,before,after,width,height,targetWidth,targetHeight,rowBytes,
        scope:'Actual dynamic tile owner vs static single-tile graph, 496B snapshots, odd view-local edges and same-encoder stereo. Controlled G-buffer coverage only; no full camera image or FPS acceptance.'};
    } catch(error){primaryError=error;throw error;}
    finally {
      const failures=[];
      try{if(encoder)owner?.discard(encoder);}catch(error){failures.push(error);}
      try{await device.queue.onSubmittedWorkDone();}catch(error){
        failures.push(error);closing=true;device.destroy();await lost;
      }
      try{await owner?.dispose();}catch(error){failures.push(error);}
      try{if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{message:error?.message??null,errors});}}
      catch(error){failures.push(error);}
      for(const r of owned.reverse())try{r.destroy();}catch(error){failures.push(error);}
      closing=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,
        'Owner GPU cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{...result,errors,compiles:records,pins});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
