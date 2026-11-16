import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { fuseDirectShadowQueryPhases } from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';

const [dawn, destination, variant='lit'] = process.argv.slice(2), out = resolve(destination);
assert.ok(['lit','unlit','lit-packed','unlit-packed','sun-packed','lit-depth','lit-demand','lit-init','sun-storage','lit-phases','lit-fused','unlit-fused'].includes(variant));
const fused=variant==='lit-fused'||variant==='unlit-fused';
const sun=variant==='sun-packed'||variant==='sun-storage',storagePolicy=variant==='sun-storage';
const phasePolicy=variant==='lit-phases',initPolicy=variant==='lit-init'||phasePolicy,demandPolicy=variant==='lit-demand'||initPolicy,depthPolicy=variant==='lit-depth'||demandPolicy,packed=variant.endsWith('-packed')||depthPolicy||storagePolicy,stride=packed?464:240;
await mkdir(out);
const save = (name, value) => writeFile(join(out, name), typeof value === 'string' || ArrayBuffer.isView(value)
  ? value : JSON.stringify(value, null, 2), { flag: 'wx' });
const h = await loadRayTransport('direct');
vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'), {window:h.window});
const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
const params = { maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,
  primaryWater:false,lineLighting:variant.startsWith('lit'),cloudTransport:false,pruneStageFunctions:packed,
  ...(packed?{proPrimarySkyMiss:true}:{}) };
const base = h.manifest.buildDirectTransportWGSL(h.ray, params);
const unoptimized = sun||depthPolicy?h.window.EngineDirectQueryComposer.composeClearDirectTransport(base)
  :packed?h.window.EngineDirectQueryComposer.composeSkySolarLocalTransport(base)
  :h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
const candidate=fused?fuseDirectShadowQueryPhases(unoptimized,h.window.EngineWgslModuleSelector)
  :phasePolicy?h.window.EngineDirectQueryComposer.optimizeClearQueryPhases(h.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base))
  :storagePolicy?h.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base)
  :initPolicy?h.window.EngineDirectQueryComposer.optimizeClearQueryInitialization(unoptimized):unoptimized;
await save('manifest.json', candidate.manifest);
const W=13,H=7,N=W*H;
const cases = (sun?[0,.5,1,1.5,2,2.5,3]:[0,1,1.5,2,2.5,3]).map(mode=>({name:'mode-'+mode,mode,shadows:true,head:!sun,lines:sun?0:3}));
if(depthPolicy)for(const mode of [.5,1.5001,2.5001])cases.push({name:'mode-'+mode,mode,shadows:true,head:true,lines:3});
if(demandPolicy)cases.push({name:'head-threshold',mode:2,shadows:true,head:true,headIntensity:.001,lines:0},
  {name:'head-above-threshold',mode:2,shadows:true,head:true,headIntensity:.001001,lines:0},
  {name:'head-rounded-threshold',mode:2,shadows:true,head:true,headIntensity:.00100000001,lines:0},
  {name:'fractional-lines',mode:3,shadows:true,head:false,lines:3.49});
if(initPolicy)for(const [name,nearLine]of [['below',.039],['boundary',.04],['above',.041]])
  cases.push({name:'near-line-'+name,mode:3,shadows:true,head:false,lines:1,nearLine});
if(!sun)cases.push({name:'off',mode:3,shadows:false,head:true,lines:3},
  {name:'head-only',mode:2,shadows:true,head:true,lines:0},
  {name:'line-only',mode:3,shadows:true,head:false,lines:3},
  {name:'no-lights',mode:3,shadows:true,head:false,lines:0},
  {name:'max-eight-lines',mode:2,shadows:true,head:true,lines:8},
  {name:'max-eight-analytic',mode:3,shadows:true,head:true,lines:8},
  {name:'max-eight-off',mode:3,shadows:false,head:true,lines:8},
  {name:'body-blocker',mode:2,shadows:true,head:true,lines:3,body:true},
  {name:'body-disabled',mode:2,shadows:true,head:true,lines:3,body:true,noBody:true},
  {name:'triangle-bvh',mode:3,shadows:true,head:true,lines:3,bvh:true},
  {name:'missing-second-body',mode:0,shadows:true,head:true,lines:3,omitBody:true},
  {name:'missing-producer',mode:0,shadows:true,head:true,lines:3,omitPrepare:true},
  {name:'missing-character',mode:0,shadows:true,head:true,lines:3,omitCharacter:true},
  {name:'missing-first-body',mode:0,shadows:true,head:true,lines:3,omitFirstBody:true},
  {name:'invalid-state',mode:0,shadows:true,head:true,lines:3,invalidState:true},
  {name:'invalid-count',mode:0,shadows:true,head:true,lines:3,invalidCount:true});
else cases.push(
  {name:'off',mode:2,shadows:false}, {name:'sun-disabled',mode:2,shadows:true,enabled:false},
  {name:'dim',mode:2,shadows:true,intensity:.0005}, {name:'intensity-threshold',mode:2,shadows:true,intensity:.001},
  {name:'intensity-above',mode:2,shadows:true,intensity:.001001},
  {name:'grazing-below',mode:2,shadows:true,direction:[1,.00005,0]},
  {name:'grazing-above',mode:2,shadows:true,direction:[1,.0002,0]},
  {name:'reverse-Sun',mode:2,shadows:true,direction:[0,-1,0]},
  {name:'small-disc',mode:2,shadows:true,radius:0}, {name:'large-disc',mode:2,shadows:true,radius:.1},
  {name:'body-blocker',mode:2,shadows:true,body:true}, {name:'body-disabled',mode:2,shadows:true,body:true,noBody:true},
  {name:'triangle-bvh',mode:0,shadows:true,bvh:true}, {name:'analytic-bvh',mode:3,shadows:true,bvh:true},
  {name:'missing-body',mode:0,shadows:true,omitBody:true}, {name:'missing-producer',mode:0,shadows:true,omitPrepare:true},
  {name:'missing-character',mode:0,shadows:true,omitCharacter:true}, {name:'missing-reduce',mode:0,shadows:true,omitReduce:true},
  {name:'invalid-state',mode:0,shadows:true,invalidState:true}, {name:'invalid-count',mode:0,shadows:true,invalidCount:true});
if(fused){
  for(let i=cases.length-1;i>=0;i--)if(cases[i].omitBody||cases[i].omitCharacter||cases[i].omitFirstBody)cases.splice(i,1);
  cases.push({name:'mode-0.5',mode:.5,shadows:true,head:true,lines:3},
    {name:'triangle-bvh-disabled',mode:3,shadows:true,head:true,lines:3,bvh:true,noCharacter:true});
}
await save('cases.json',cases);
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
const report={scope:sun?'Controlled synthetic primary hits, directional solar visibility; not full scene/relief/FPS acceptance':'Controlled synthetic primary hits, real local-light/shadow math; not full scene/relief/FPS acceptance',
  lineLighting:params.lineLighting,...(packed?{packed:true,stride}:{}),errors:[],compiles:[],records:[]};
if(sun)report.directional=true;
if(fused)Object.assign(report,{fusion:true,globalRelief:false,syntheticPrimaryHits:true,
  excludedControls:['missing-second-body','missing-character','missing-first-body'],
  scratchBlockedWitnesses:0,scratchClearWitnesses:0});
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
 const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
 report.adapter=Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]]));
 const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:8}});
 const owned=[],own=x=>(owned.push(x),x);
 const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
  if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
 device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
 let closing=false;const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
 try{
  device.pushErrorScope('validation');
  const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
  const frame=new Float32Array(128);frame.set([W,H,0,0]);frame.set([0,3,-8,60],4);
  frame.set([0,8,0,4],32);frame.set([1,.8,.5,0],36);frame.set([0,-1,0,-1],92);
  frame.set([0,-20,0,3],56);frame[89]=20;frame[91]=.45;
  frame.set([0,0,1,1],72);frame.set([1,0,0,0],76);frame.set([0,1,0,0],80);
  frame[27]=1;frame[31]=1;frame[98]=1;frame[99]=0;
  const frameBuffer=buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
  const spheres=new Float32Array(32*16);spheres.set([-.8,5,0,.6,1,1,1,0]);
  const boxes=new Float32Array(32*24);boxes.set([1,5,.1,.5,1,0,0,.8,0,1,0,.5,0,0,1,0,1,1,1,.5,0,0,0,0]);
  const character=new Float32Array(128);character.set([0,4.5,0,.45,0,6,0,0]);
  const lights=new Float32Array(8*12);
  lights.set([-3,7,-1,.12,3,7,-1,4,1,.2,.1,0],0);
  lights.set([-2,6,2,.2,2,6,2,3,.1,.4,1,0],12);
  lights.set([0,-4,0,.1,1,-4,0,6,.2,1,.2,0],24);
  for(let i=3;i<8;i++)lights.set([-2+i*.4,7,-2+i*.3,.13,1+i*.4,7,-2+i*.3,2,.3,.2+i*.06,.4,0],i*12);
  const resources=new Map([[0,frameBuffer],[1,buffer(spheres,storage)],[6,buffer(boxes,storage)],
    [7,buffer(character,storage)],[12,buffer(lights,storage)],...[16,17,18].map(b=>[b,buffer(new Float32Array(128),storage)])]);
  await save('spheres.bin',spheres);await save('boxes.bin',boxes);await save('lights.bin',lights);
  const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
  device.queue.writeTexture({texture:dummy},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]);
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
  const sceneLayout=device.createBindGroupLayout({entries:contracts.sceneLayout});
  const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:contracts.sceneLayout.map(e=>({binding:e.binding,
    resource:e.buffer?{buffer:resources.get(e.binding)}:e.binding===2?sampler:dummy.createView()}))});
  const textures=[];
  for(let b=0;b<5;b++)textures.push(own(device.createTexture({size:[W,H],format:b===0?'rgba32float':'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST})));
  const hit0=new Float32Array(N*4),hit1=new Uint16Array(N*4),hit2=new Uint16Array(N*4),hit3=new Uint16Array(N*4);
  for(let i=0;i<N;i++){
    hit0.set([0,i%11===0?-1:1,0,i%17===0?-1:8],i*4);
    hit1.set([0x3800,0x3800,0x3800,0],i*4);
    hit2.set([0x3800,i%19===0?0x4000:0,i%13===0?0x4400:i%3===0?0x4000:sun&&i%5===0?0x3c00:0,0xbc00],i*4);
  }
  for(const [b,data]of [hit0,hit1,hit2,hit3].entries()){
    device.queue.writeTexture({texture:textures[b]},data,{bytesPerRow:W*(b===0?16:8)},[W,H]);await save('hit'+b+'.bin',data);
  }
  const effectsKey=contracts.passLayouts.direct;
  const effectsLayout=device.createBindGroupLayout({entries:contracts.layouts[effectsKey]});
  const effectsGroup=device.createBindGroup({layout:effectsLayout,entries:contracts.bindings[effectsKey].map(binding=>({binding,resource:textures[binding].createView()}))});
  const tile=buffer(new Uint32Array([0,0,W,H]),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
  const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'storage'}},
    {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:16}}]});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[sceneLayout,effectsLayout,layout]});
  const pipelines={};
  const reduceId=sun?'directSolarVisibility':'directShadowReduce';
  const selectedIds=sun?['directSunShadowPrepare','directSunShadowBody','directSunShadowCharacter','directSolarVisibility']:null;
  const codes={reference:h.window.EngineWgslModuleSelector.selectStageModuleSource(base.files[sun?'direct-solar-visibility.wgsl':'direct-lighting.wgsl'],'directMain')};
  for(const stage of candidate.manifest.stageCatalog.filter(s=>sun?selectedIds.includes(s.id):s.id.startsWith('directShadow')||s.id==='directLighting'))codes[stage.id]=candidate.files[stage.file];
  if(fused)for(const stage of unoptimized.manifest.stageCatalog.filter(s=>s.id.startsWith('directShadow')||s.id==='directLighting'))codes['legacy-'+stage.id]=unoptimized.files[stage.file];
  const countField=packed?'skyExpected':'sampleCount';
  const countLine=`  let count = directStageRecords[recordIndex].${countField};`;
  assert.equal(codes[reduceId].split(countLine).length,2);
  codes.invalidCount=codes[reduceId].replace(countLine,`  directStageRecords[recordIndex].${countField} = ${sun?11:6}u;\n`+countLine);
  codes.invalidState=codes[reduceId].replace(countLine,
    `  if (directStageRecords[recordIndex].${countField} > 0u) { directStageRecords[recordIndex].${packed?'skyQueries':'samples'}[0].state = 9u; }\n`+countLine);
  if(fused){codes['legacy-invalidCount']=codes.invalidCount;codes['legacy-invalidState']=codes.invalidState;}
  for(const [name,code]of Object.entries(codes)){
    await save(name+'.wgsl',code);const start=performance.now();
    const module=device.createShaderModule({code});const info=await module.getCompilationInfo();
    assert.deepEqual(info.messages.filter(m=>m.type==='error'),[]);
    pipelines[name]=await device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint:'directMain'}});
    report.compiles.push({name,ms:performance.now()-start});
  }
  const buffers=[buffer(N*16,storage|GPUBufferUsage.COPY_SRC),buffer(N*stride,storage|GPUBufferUsage.COPY_SRC)];
  if(fused)buffers.push(buffer(N*stride,storage|GPUBufferUsage.COPY_SRC));
  const groups=buffers.map(b=>device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:b}},{binding:1,resource:{buffer:tile}}]}));
  const reads=buffers.map(b=>buffer(b.size,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST));
  for(const c of cases){
    if(initPolicy){
      frame.set(c.nearLine?[0,0,-8,0]:[0,3,-8,60],4);
      const actualLights=lights.slice();
      if(c.nearLine)actualLights.set([-1,c.nearLine,0,.12,1,c.nearLine,0,4,1,.2,.1,0]);
      device.queue.writeBuffer(resources.get(12),0,actualLights);await save(c.name+'-lights.bin',actualLights);
    }
    frame[13]=c.shadows?1:0;frame[14]=c.mode;frame[35]=c.headIntensity??(c.head?4:0);frame[90]=c.lines??0;
    if(sun){frame.set([...(c.direction??[0,1,0]),c.intensity??36],40);frame[44]=c.enabled===false?0:1;frame[45]=c.radius??.00465;}
    frame[98]=c.noCharacter?0:c.bvh?-1:1;frame[99]=c.bvh?8:0;
    frame[27]=c.body?0:1;frame[31]=c.body?0:1;
    if(c.body){frame.set([0,5.5,-.1,Math.hypot(2.5,7.9)-1.2],56);frame[89]=c.noBody ? .4 : 1.2;frame[98]=0;}
    else{frame.set([0,-20,0,3],56);frame[89]=20;}
    character.fill(0);
    if(c.bvh)character.set([-2,5,-1,1,2,5,1,0,-2,5,-1,2,5,-1,0,5,1],0);
    else character.set([0,4.5,0,.45,0,6,0,0]);
    device.queue.writeBuffer(frameBuffer,0,frame);device.queue.writeBuffer(resources.get(7),0,character);
    await save(c.name+'-frame.bin',frame);await save(c.name+'-character.bin',character);
    const words=stride/4,initial=new Uint32Array(N*words).fill(0x7fc01234);
    for(let i=0;i<N;i++){initial.fill(0,i*words,i*words+(packed?10:8));initial[i*words+3]=sun?0:0x3f800000;
      if(!packed)initial[i*words+5]=0x3f800000;}
    device.queue.writeBuffer(buffers[0],0,new Uint8Array(N*16));device.queue.writeBuffer(buffers[1],0,initial);
    if(fused)device.queue.writeBuffer(buffers[2],0,initial);
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
    pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,effectsGroup);
    pass.setBindGroup(2,groups[0]);pass.setPipeline(pipelines.reference);pass.dispatchWorkgroups(Math.ceil(W/8),Math.ceil(H/8));
    const actualDispatches=[];
    for(const route of fused?[{graph:candidate,index:1,prefix:''},{graph:unoptimized,index:2,prefix:'legacy-'}]:[{graph:candidate,index:1,prefix:''}]){
    pass.setBindGroup(2,groups[route.index]);
    let bodyPosition=0,emitter=-1;
    const depths=depthPolicy?h.window.EngineDirectQueryComposer.resolveQueryDispatchDepths(
      h.window.EngineDirectQueryComposer.getQueryDispatchRules(candidate.manifest),frame[14]):null;
    const mask=demandPolicy?h.window.EngineDirectQueryComposer.resolveQueryDispatchMask(
      h.window.EngineDirectQueryComposer.getQueryDemandRules(candidate.manifest),{headlampIntensity:frame[35],lineCount:frame[90]}):null;
    for(const [stageIndex,id]of route.graph.manifest.executionStageIds.entries()){
      if(!(sun?selectedIds.includes(id):id.startsWith('directShadow')||id==='directLighting'))continue;
      if(mask?.[stageIndex]===false)continue;
      if(id===(sun?'directSunShadowPrepare':'directShadowPrepare')){bodyPosition=0;emitter++;}
      if(id===(sun?'directSunShadowPrepare':'directShadowPrepare')&&c.omitPrepare)continue;
      if(id===(sun?'directSunShadowBody':'directShadowBody')){
        bodyPosition=phasePolicy?(emitter===0?2:1):bodyPosition+1;
        if((sun||bodyPosition===2)&&c.omitBody||bodyPosition===1&&c.omitFirstBody)continue;
      }
      if(id===(sun?'directSunShadowCharacter':'directShadowCharacter')&&c.omitCharacter)continue;
      if(id===reduceId&&c.omitReduce)continue;
      const selected=id===reduceId&&c.invalidCount?'invalidCount':id===reduceId&&c.invalidState?'invalidState':id;
      const depth=depths?.[stageIndex]??(id==='directShadowQuery'?5:/Body|Character/.test(id)?sun?10:5:1);
      actualDispatches.push({id,stageIndex,depth});
      pass.setPipeline(pipelines[route.prefix+selected]);pass.dispatchWorkgroups(Math.ceil(W/8),Math.ceil(H/8),depth);
    }
    }
    pass.end();for(let k=0;k<buffers.length;k++)encoder.copyBufferToBuffer(buffers[k],0,reads[k],0,reads[k].size);
    device.queue.submit([encoder.finish()]);
    const raw=[];for(const read of reads){await read.mapAsync(GPUMapMode.READ);raw.push(Buffer.from(read.getMappedRange().slice(0)));read.unmap();}
    await save(c.name+'-reference.bin',raw[0]);await save(c.name+'-candidate.bin',raw[1]);
    let blockedLanes=0,clearLanes=0;
    if(fused){
      await save(c.name+'-legacy.bin',raw[2]);
      assert.deepEqual(raw[1],raw[2],c.name+': full 240B scratch must be bit exact');
      if(!c.omitPrepare&&!c.invalidCount&&!c.invalidState)for(let i=0;i<N;i++){
        const count=raw[1].readUInt32LE(i*stride+24);assert.ok(count<=5);
        for(let lane=0;lane<count;lane++){
          const state=raw[1].readUInt32LE(i*stride+80+lane*32+12);
          if(state===1)blockedLanes++;
          if(state===4)clearLanes++;
        }
      }
      report.scratchBlockedWitnesses+=blockedLanes;report.scratchClearWitnesses+=clearLanes;
    }
    let maxError=0,errors=0,positive=0;
    for(let i=0;i<N;i++){
      if(raw[1].readUInt32LE(i*stride+(packed?32:28))!==0||sun&&raw[1].readUInt32LE(i*stride+28)===3)errors++;
      for(const k of sun?[3]:[0,1,2]){
        const a=raw[0].readFloatLE(i*16+k*4),b=raw[1].readFloatLE(i*stride+k*4);
        assert.ok(Number.isFinite(a)&&Number.isFinite(b));if(a>0)positive++;
        maxError=Math.max(maxError,Math.abs(a-b));
      }
    }
    let clearPoisonWitnesses=0;
    if(initPolicy&&c.nearLine)for(let i=0;i<N;i++){
      const start=i*stride+48+2*32;
      if(raw[1].readUInt32LE(start+28)===4&&[0,4,8,16,20,24].every(offset=>raw[1].readUInt32LE(start+offset)===0x7fc01234)
          &&raw[1].readUInt32LE(i*stride+48+7*32+12)===0x7fc01234)clearPoisonWitnesses++;
    }
    if(initPolicy&&c.nearLine)assert.equal(clearPoisonWitnesses>0,c.name==='near-line-boundary','Near-source clear-only poison witness');
    report.records.push({name:c.name,maxError,queryErrors:errors,positiveChannels:positive,
      ...(fused?{scratchBitExact:true,comparedScratchBytes:raw[1].length,blockedLanes,clearLanes}:{}),
      ...(demandPolicy?{dispatches:actualDispatches}:{}),...(initPolicy?{clearPoisonWitnesses}:{})});
    if(c.omitBody||c.omitPrepare||c.omitCharacter||c.omitReduce||c.omitFirstBody&&params.lineLighting||c.invalidCount||c.invalidState)
      assert.ok(errors>0,'Missing or invalid work must reject unresolved samples');
    else {assert.equal(errors,0);assert.ok(maxError<.00002,`${c.name}: ${maxError}`);
      if(phasePolicy)assert.equal(maxError,0,'Pruned phases preserve every RGB F32 value');}
  }
  const body=await readFile(join(out,'body-blocker-reference.bin'));
  const clear=await readFile(join(out,'body-disabled-reference.bin'));
  report.bodyWitnessChannels=0;
  for(let i=0;i<N;i++)for(const k of sun?[3]:[0,1,2])if(clear.readFloatLE(i*16+k*4)-body.readFloatLE(i*16+k*4)>.001)report.bodyWitnessChannels++;
  assert.ok(report.bodyWitnessChannels>0,'Canonical body query must affect actual colors');
  if(fused){
    assert.ok(report.scratchBlockedWitnesses>0,'Must observe actual blocked final sample lanes');
    assert.ok(report.scratchClearWitnesses>0,'Must observe actual clear final sample lanes');
    const bvh=await readFile(join(out,'triangle-bvh-reference.bin'));
    const disabled=await readFile(join(out,'triangle-bvh-disabled-reference.bin'));
    report.bvhWitnessChannels=0;
    for(let i=0;i<N;i++)for(let k=0;k<3;k++)if(disabled.readFloatLE(i*16+k*4)-bvh.readFloatLE(i*16+k*4)>.001)report.bvhWitnessChannels++;
    assert.ok(report.bvhWitnessChannels>0,'Real triangle BVH must affect actual colors');
  }
  report.additionalLightWitnessChannels=0;
  if(!sun){const eight=await readFile(join(out,'max-eight-off-reference.bin')),three=await readFile(join(out,'off-reference.bin'));
    for(let i=0;i<N;i++)for(let k=0;k<3;k++)if(eight.readFloatLE(i*16+k*4)-three.readFloatLE(i*16+k*4)>.001)report.additionalLightWitnessChannels++;}
  if(params.lineLighting)assert.ok(report.additionalLightWitnessChannels>0,'Extra line emitters must actually contribute');
  else assert.equal(report.additionalLightWitnessChannels,0,'Disabled line source must remain absent');
  assert.equal(await device.popErrorScope(),null);assert.deepEqual(report.errors,[]);
 }finally{await device.queue.onSubmittedWorkDone();for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();await lost;}
 assert.deepEqual(report.errors,[]);
});
await save('report.json',report);console.log(JSON.stringify(report));
