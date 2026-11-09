import assert from 'node:assert/strict';
import {buildCurrentSkyInterpolationFixture} from './current-sky-interpolation-fixture.mjs';
import {decodeHalf} from '../dof-prefilter-gpu.mjs';
import {packControlledSceneGeometry} from './controlled-scene-buffers.mjs';
import {makeIndirectHitCases,packIndirectHitInputs,compareIndirectHitReference,summarizeIndirectHitQualification,compareIndirectComposedReference}
  from './indirect-hit-validation.mjs';
import {createIndirectSkyReferenceRunner} from './indirect-sky-reference-runner.mjs';

/** Controlled actual-surface dispatch checks, not a canonical transport oracle. */
export async function runIndirectSkyContinuationSmoke({device,graph,pipelines,contracts,save,reference=null,skyReference=null}) {
  const fixture=await buildCurrentSkyInterpolationFixture(), {scene,metadata:m}=fixture;
  const owned=[], resources=new Map(), results=[];
  const own=x=>(owned.push(x),x);
  const buffer=(data,usage)=>{
    const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
    if(typeof data!=='number')device.queue.writeBuffer(b,0,data);
    return b;
  };
  try {
  const rw=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
  const uniform=data=>buffer(data,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
  const {geometry}=scene, {spheres,boxes}=packControlledSceneGeometry(geometry);
  if(reference)for(const [name,data] of Object.entries({spheres,boxes,terrain:scene.terrain,relief:scene.relief}))
    await save('smoke-'+name+'.bin',new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
  const frame=fixture.frames[3].slice(), receiver=m.surface.receivers[2];
  const distance=Math.hypot(...receiver.position);
  frame[0]=1;frame[1]=1;frame[27]=geometry.spheres.length;frame[31]=geometry.boxes.length;frame[63]=1;frame[123]=1;
  frame.set(receiver.position.map(v=>v/distance),72);
  await save('smoke-fixture.json',{receiver,surface:m.surface,scope:'Fresh actual ETOPO surface/house/props; controlled floor G-buffer. No full camera image or canonical numerical oracle.'});
  await save('smoke-frame.json',Array.from(frame));
  const frameBuffer=uniform(frame);
  resources.set('scene:0',frameBuffer);
  for(const [binding,data] of [[1,spheres],[6,boxes],[16,scene.terrain],[18,scene.relief],
    ...[7,12,17].map(b=>[b,new Float32Array(128)])])resources.set('scene:'+binding,buffer(data,rw));
  const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
  device.queue.writeTexture({texture:dummy},new Uint8Array([90,105,65,255]),{bytesPerRow:4},[1,1]);
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
  for(const e of contracts.sceneLayout)if(!resources.has('scene:'+e.binding))resources.set('scene:'+e.binding,e.binding===2?sampler:dummy.createView());
  const targets=new Map();
  for(const b of contracts.bindings.indirect) {
    const t=own(device.createTexture({size:[1,1],format:b===0?'rgba32float':'rgba16float',
      usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC}));
    targets.set(b,t);resources.set('indirect:'+b,t.createView());
  }
  const words=new Map([[0,0],[.5,0x3800],[1,0x3c00],[-1,0xbc00],[7.25,0x4740]]);
  const write=(b,v)=>device.queue.writeTexture({texture:targets.get(b)},b===0?new Float32Array(v):new Uint16Array(v.map(x=>{
    assert.ok(words.has(x));return words.get(x);
  })),{bytesPerRow:b===0?16:8},[1,1]);
  write(0,[...m.surface.up,distance]);write(1,[.5,.5,.5,0]);write(2,[1,0,1,-1]);write(3,[0,0,0,0]);
  resources.set('state',buffer(graph.manifest.state.bytes,rw));
  resources.set('tile',uniform(new Uint32Array([0,0,1,1,1,0,0,0])));
  // Unsupported domain forces the exact continuation; this does not admit a new field.
  resources.set('domain',uniform(new Float32Array(20)));
  const field=own(device.createTexture({size:[1,1],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
  device.queue.writeTexture({texture:field},new Float32Array(4),{bytesPerRow:16},[1,1]);resources.set('field',field.createView());
  const kinds=[['view',4],['sun',48],['hit',8]];
  for(const [name,count] of kinds) {
    resources.set(name+'Queries',buffer(count*32,rw));
    resources.set(name+'Results',buffer(count*4,rw));
    resources.set(name+'Ready',buffer(count*4,rw));
    resources.set(name+'Admission',uniform(new Uint32Array([count,1,1,1])));
  }
  const groups=new Map();
  for(const s of graph.stages)groups.set(s.id,s.bindGroups.map((layout,i)=>device.createBindGroup({
    layout:pipelines.get(s.id).getBindGroupLayout(i),entries:layout.entries.map(e=>{
      const role=s.resources[`${i}:${e.binding}`],value=resources.get(role);assert.ok(value,role);
      return {binding:e.binding,resource:e.buffer?{buffer:value}:value};
    })})));
  const read=buffer(256,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const stateRead=buffer(graph.manifest.state.bytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const poison=buffer(new Uint16Array(128).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
  let referenceInput,referenceOutput,referenceRead,referenceGroups;
  if(reference) {
    referenceInput=buffer(4*80,rw);referenceOutput=buffer(4*16,rw);
    referenceRead=buffer(4*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
    resources.set('referenceInput',referenceInput);resources.set('referenceOutput',referenceOutput);
    resources.set('referenceAdmission',uniform(new Uint32Array([4,1,0,0])));
    referenceGroups=reference.stage.bindGroups.map((layout,i)=>device.createBindGroup({layout:reference.pipeline.getBindGroupLayout(i),
      entries:layout.entries.map(e=>{
        const role=reference.stage.resources[`${i}:${e.binding}`],value=resources.get(role);assert.ok(value,role);
        return {binding:e.binding,resource:e.buffer?{buffer:value}:value};
      })}));
  }
  const skyRunner=skyReference?createIndirectSkyReferenceRunner({device,definition:skyReference,pipelines,resources,
    buffer,uniform,own,config:fixture.config,save}):null;
  const cases=reference?makeIndirectHitCases(frame,m.surface):['active','missing-sun-root','no-gi'].map(mode=>{
    const current=frame.slice();if(mode==='no-gi')current[63]=0;
    return {mode,frame:current,omit:mode==='missing-sun-root'?'sunRoot':null};
  });
    for(const testCase of cases) {
      const {mode,frame:current}=testCase;
      device.pushErrorScope('validation');
      device.queue.writeBuffer(frameBuffer,0,current);
      write(8,mode==='no-gi'?[.5,.5,.5,7.25]:[0,0,0,7.25]);
      const encoder=device.createCommandEncoder();encoder.clearBuffer(resources.get('state'));
      for(const [name,count] of kinds) {
        encoder.clearBuffer(resources.get(name+'Ready'));
        encoder.clearBuffer(resources.get(name+'Queries'));
        device.queue.writeBuffer(resources.get(name+'Results'),0,new Uint32Array(count).fill(0x7fc0a111));
      }
      encoder.copyBufferToTexture({buffer:poison,bytesPerRow:256},{texture:targets.get(9)},[1,1]);
      for(const s of graph.stages) {
        if(testCase.omit===s.id)continue;
        const pass=encoder.beginComputePass();pass.setPipeline(pipelines.get(s.id));
        groups.get(s.id).forEach((g,i)=>pass.setBindGroup(i,g));
        pass.dispatchWorkgroups(1);pass.end();
      }
      encoder.copyTextureToBuffer({texture:targets.get(9)},{buffer:read,bytesPerRow:256},[1,1]);
      encoder.copyBufferToBuffer(resources.get('state'),0,stateRead,0,graph.manifest.state.bytes);
      device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
      const validation=await device.popErrorScope();
      await save('smoke-'+mode+'-validation.json',{message:validation?.message ?? null});
      assert.equal(validation,null);
      await read.mapAsync(GPUMapMode.READ);let output;
      try {const b=new DataView(read.getMappedRange());output=Array.from({length:4},(_,i)=>decodeHalf(b.getUint16(i*2,true)));}finally{read.unmap();}
      await stateRead.mapAsync(GPUMapMode.READ);let lanes,pixel;
      try {const b=new DataView(stateRead.getMappedRange());
        pixel={diffuse:Array.from({length:4},(_,j)=>b.getFloat32(j*4,true)),staged:Array.from({length:4},(_,j)=>b.getFloat32(16+j*4,true))};
        lanes=Array.from({length:4},(_,i)=>{
        const o=graph.manifest.state.laneOffset+i*graph.manifest.state.laneStride;
        return {origin:Array.from({length:4},(_,j)=>b.getFloat32(o+graph.manifest.state.laneFields.origin+j*4,true)),
          direction:Array.from({length:4},(_,j)=>b.getFloat32(o+graph.manifest.state.laneFields.direction+j*4,true)),
          radiance:Array.from({length:4},(_,j)=>b.getFloat32(o+graph.manifest.state.laneFields.radiance+j*4,true)),
          meta:Array.from({length:4},(_,j)=>b.getUint32(o+graph.manifest.state.laneFields.meta+j*4,true)),
          hitNormalT:Array.from({length:4},(_,j)=>b.getFloat32(o+graph.manifest.state.laneFields.hitNormalT+j*4,true)),
          hitColorEmission:Array.from({length:4},(_,j)=>b.getFloat32(o+graph.manifest.state.laneFields.hitColorEmission+j*4,true))};
      });}finally{stateRead.unmap();}
      const record={mode,frame:Array.from(current),output:output.map(v=>Number.isNaN(v)?'NaN':v),lanes,pixel};
      await save('smoke-'+mode+'.json',record);
      if(reference) {
        const input=packIndirectHitInputs(lanes,1,{allowInactive:mode==='no-gi'});
        device.pushErrorScope('validation');
        device.queue.writeBuffer(referenceInput,0,input);
        device.queue.writeBuffer(referenceOutput,0,new Uint32Array(16).fill(0x7fc0a111));
        const e=device.createCommandEncoder(),pass=e.beginComputePass();pass.setPipeline(reference.pipeline);
        referenceGroups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(1);pass.end();
        e.copyBufferToBuffer(referenceOutput,0,referenceRead,0,64);
        device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();
        const error=await device.popErrorScope();
        await save('smoke-'+mode+'-reference-validation.json',{message:error?.message??null});assert.equal(error,null);
        await referenceRead.mapAsync(GPUMapMode.READ);let values;
        try{values=Array.from(new Float32Array(referenceRead.getMappedRange().slice(0)));}finally{referenceRead.unmap();}
        await save('smoke-'+mode+'-reference.json',{inputWords:Array.from(new Uint32Array(input.buffer)),
          output:values.map(v=>Number.isNaN(v)?'NaN':v)});
        record.comparison=compareIndirectHitReference(lanes,values,current,
          {omittedHit:mode==='missing-hit-root',allowInactive:mode==='no-gi'});
        if(testCase.litRequired)assert.ok(record.comparison.some(h=>h.lit),'Lit secondary geometry required');
        if(skyRunner)record.composed=compareIndirectComposedReference(record,values,await skyRunner.run(lanes,mode));
      }
      if(mode==='active') {
        assert.ok(output.every(Number.isFinite));assert.equal(output[3],7.25);
        assert.ok(output.slice(0,3).reduce((s,x)=>s+x,0)>1e-5,'Known outdoor floor must receive energy');
        assert.ok(lanes.some(l=>l.meta[1]===1 && l.meta[2]===0),'At least one lane must use the exact sky continuation');
      } else if(mode.startsWith('missing-'))assert.ok(output.every(Number.isNaN),'Missing required roots must not publish black');
      else if(mode==='no-gi')assert.deepEqual(output,[.5,.5,.5,7.25]);
      else {assert.ok(output.every(Number.isFinite));assert.equal(output[3],7.25);}
      results.push(record);
    }
    await save('smoke-results.json',results);
    if(reference)return {...summarizeIndirectHitQualification(results),results,
      ...(skyRunner?{composedReferencePassed:true,scope:'Controlled full composed output vs canonical hit oracle plus alternate source-derived phase-factored point-sky graph. Not unmodified monolithic sky execution, whole camera image, startup, host activation or FPS acceptance.'}:{})};
    return {passed:true,results,scope:'Actual controlled 1px full graph dispatch/liveness/sky-root omission/noGI only. Does not require a live deferred hit. Not hit-path acceptance, canonical numeric equivalence, image, host lifecycle or FPS acceptance.'};
  } finally {
    try {await device.queue.onSubmittedWorkDone();}
    finally {for(const x of owned.reverse())x.destroy();}
  }
}
