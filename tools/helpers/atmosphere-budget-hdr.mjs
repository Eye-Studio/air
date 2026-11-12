import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {create as createPairTiming} from './atmosphere-budget-pair-timing.mjs';
import {buildAtmosphereQueryCounters} from './atmosphere-query-counters.mjs';
import {buildAtmosphereQuerySamples} from './atmosphere-query-samples.mjs';
import {buildAtmosphereRequestGather} from './atmosphere-request-gather.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createAtmosphereTiledGather} from '../../rhi/atmosphere-tiled-gather.mjs';
import {buildAtmosphereScalarQueryStage,buildAtmosphereScalarValidationStage} from './atmosphere-scalar-query-stage.mjs';
import {buildAtmosphereFixedSlotStages} from './atmosphere-fixed-slot-stages.mjs';
import {buildAtmosphereHorizonRepairStages} from './atmosphere-horizon-repair-stages.mjs';
import {createAtmosphereStageTiming} from './atmosphere-stage-timing.mjs';
import {atmosphereQueryTiles} from '../../rhi/atmosphere-query-tiles.mjs';
import {buildAtmosphereBoundedCooperativeStage} from './atmosphere-bounded-cooperative-stage.mjs';
import {buildReliefActorContextSource} from './relief-actor-context-source.mjs';

function gatherSelector() {
  const window={};
  vm.runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector;
  selector.selectStageModuleSource('@group(0) @binding(0) var<storage, read_write> n: atomic<u32>; @compute @workgroup_size(1) fn main(){atomicAdd(&n,1u);}', 'main');
  return selector;
}

export async function readAtmosphereQaBuffer(buffer, mode) {
  await buffer.mapAsync(mode);
  try { return Buffer.from(buffer.getMappedRange().slice(0)); }
  finally { buffer.unmap(); }
}

/** QA-only private-output comparison at the actual atmosphere encoder boundary.
 * Reuses the existing poison/map/fence owner, NOT its aerial approximation.
 * Neither alternative replaces the displayed target or the scene resources.
 */
export function createAtmosphereBudgetHDR({save,pairedTiming=false,reuseQuadrature=false,attributeQueries=false,attributeSamples=false,gatherRequests=false,tiledGather=false,scalarQueries=false,fixedSlots=false,horizonRepair=false,measureStages=false,queryCapacity=4096,boundedCooperative=false,actorContext=false}){
  assert.equal(typeof pairedTiming,'boolean');
  assert.equal(typeof reuseQuadrature,'boolean');
  assert.equal(typeof attributeQueries,'boolean');assert.ok(!attributeQueries||!pairedTiming&&!reuseQuadrature);
  assert.equal(typeof attributeSamples,'boolean');assert.ok(!attributeSamples||attributeQueries);
  assert.equal(typeof gatherRequests,'boolean');assert.ok(!gatherRequests||attributeQueries&&!attributeSamples);
  assert.equal(typeof tiledGather,'boolean');assert.ok(!tiledGather||gatherRequests);
  assert.equal(typeof scalarQueries,'boolean');assert.ok(!scalarQueries||tiledGather);
  assert.equal(typeof fixedSlots,'boolean');assert.ok(!fixedSlots||tiledGather&&!scalarQueries);
  assert.equal(typeof horizonRepair,'boolean');assert.ok(!horizonRepair||fixedSlots);
  assert.equal(typeof boundedCooperative,'boolean');assert.ok(!boundedCooperative||attributeQueries&&!gatherRequests&&!attributeSamples);
  assert.equal(typeof actorContext,'boolean');assert.ok(!actorContext||!attributeQueries&&!reuseQuadrature&&!pairedTiming);
  assert.equal(typeof measureStages,'boolean');assert.ok(!measureStages||horizonRepair||boundedCooperative||actorContext);
  let stageTimer;
  let queryPipeline,queryValidation,resolvePipeline,repairPipeline,tileScratch,forceMissing,forcePoison;
  assert.ok([4096,16384,65536].includes(queryCapacity));assert.ok(queryCapacity===4096||horizonRepair);
  const plan=atmosphereQueryTiles({width:512,height:320,capacity:queryCapacity,maxRequestsPerPixel:12});
  let captureTileIndex=0;
  if(scalarQueries||fixedSlots){let index=0;for(const tile of plan){
    if(192>=tile.x&&192<tile.x+tile.width&&156>=tile.y&&156<tile.y+tile.height){captureTileIndex=index;break;}index++;
  }}
  let tileOwner;
  const gatherCapacity=queryCapacity;
  let gatherEpoch=0;
  const requestSelector=gatherRequests||boundedCooperative?gatherSelector():null;
  const modules=new WeakMap(),groups=new WeakMap();
  let originalCode,candidateCode,candidate,pipelineLayout,canonical,device,owner,armed,promise,last;
  let timing,canonicalGroup,candidateGroup;
  let diagnostic,diagnosticGroup,counterTexture,counterRead,labels,diagnosticSource;
  let sampleBuffer,sampleRead,sampleContract;
  const uniformWrites=new WeakMap();let sampledUniforms;
  let frameVariant='candidate';
  const reports=[];
  const sha=s=>createHash('sha256').update(s).digest('hex');
  return {
    install(host){
      const api=host.window.EngineAtmosphereQueryBudget;assert.equal(typeof api?.build,'function');
      host.window.EngineAtmosphereQueryBudget={...api,build(source,budget){
        const legacy=api.build(source,budget);
        const code=reuseQuadrature?api.build(source,budget,{reuseQuadrature:true}):legacy;
        if(reuseQuadrature)assert.notEqual(code,legacy,'Selected builder must implement quadrature reuse');
        const reference=reuseQuadrature?legacy:source;
        assert.ok(!originalCode||originalCode===reference,'One current immutable atmosphere source');
        originalCode=reference;return code;
      }};
    },
    module(module,descriptor){modules.set(module,descriptor.code);},
    pipeline(pipeline,descriptor){
      if(descriptor.label?.startsWith('qa-'))return;
      const code=modules.get(descriptor.compute?.module);
      if(code?.includes('fn integrateAtmosphereSegmentBounded(')){
        assert.ok(!candidate||candidate===pipeline);candidate=pipeline;candidateCode=code;pipelineLayout=descriptor.layout;
      }
    },
    group(group,descriptor){groups.set(group,descriptor);},
    bufferWrite(buffer,offset,data,dataOffset,size){
      if(!attributeSamples||offset!==0||data.byteLength!==496)return;
      assert.ok(dataOffset===undefined&&size===undefined,'Full frame uniform upload required');
      uniformWrites.set(buffer,Buffer.from(new Uint8Array(data.buffer,data.byteOffset,data.byteLength)));
    },
    async prepare(gpu,host){
      device=gpu;assert.ok(candidate&&originalCode&&candidateCode&&pipelineLayout);
      // Attribution compares instrumented delivered code with itself, not the old unbounded method.
      if(attributeQueries)originalCode=candidateCode;
      if(actorContext){originalCode=candidateCode;candidateCode=buildReliefActorContextSource(candidateCode);}
      await save('budget-canonical-atmosphere.wgsl',originalCode);await save('budget-candidate-atmosphere.wgsl',candidateCode);
      device.pushErrorScope('validation');
      try{
        const module=device.createShaderModule({label:'qa-canonical-atmosphere',code:originalCode});
        canonical=await device.createComputePipelineAsync({label:'qa-canonical-atmosphere',layout:pipelineLayout,
          compute:{module,entryPoint:'atmosphereMain'}});
      }finally{const error=await device.popErrorScope();assert.equal(error,null,error?.message);}
      if(actorContext){
        device.pushErrorScope('validation');
        try{diagnostic=await device.createComputePipelineAsync({label:'qa-relief-actor-context',layout:pipelineLayout,
          compute:{module:device.createShaderModule({code:candidateCode}),entryPoint:'atmosphereMain'}});}
        finally{const error=await device.popErrorScope();assert.equal(error,null,error?.message);}
      }
      if(attributeQueries){
        const fixedStages=fixedSlots?(horizonRepair?buildAtmosphereHorizonRepairStages:buildAtmosphereFixedSlotStages)(candidateCode,{selector:requestSelector}):null;
        const built=boundedCooperative?buildAtmosphereBoundedCooperativeStage(candidateCode,{selector:requestSelector,counts:true}):fixedStages?{source:fixedStages.gather,controlBytes:32}:(gatherRequests?buildAtmosphereRequestGather:attributeSamples?buildAtmosphereQuerySamples:buildAtmosphereQueryCounters)(candidateCode,{selector:requestSelector??host.window.EngineWgslModuleSelector,tiled:tiledGather,captureResult:scalarQueries});labels=built.labels;diagnosticSource=built.source;
        if(attributeSamples){sampleContract={recordBytes:built.recordBytes,recordCount:built.recordCount,returnClasses:built.returnClasses};await save('atmosphere-query-sample-contract.json',sampleContract);}
          await save('atmosphere-query-counters.wgsl',built.source);await save('atmosphere-query-counter-labels.json',labels??[]);
        device.pushErrorScope('validation');
        try{
          const extra=device.createBindGroupLayout({entries:boundedCooperative?[{binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage',minBindingSize:4}}]:gatherRequests?[{binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage',minBindingSize:64+built.controlBytes}}]:[{binding:0,visibility:GPUShaderStage.COMPUTE,
            storageTexture:{access:'write-only',format:'rgba32uint',viewDimension:'2d-array'}},
            ...(attributeSamples?[{binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage',minBindingSize:128}}]:[])]});
          const layout=device.createPipelineLayout({bindGroupLayouts:[candidate.getBindGroupLayout(0),candidate.getBindGroupLayout(1),extra]});
          const module=device.createShaderModule({label:'qa-atmosphere-query-counters',code:built.source});
          const info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
          await save('atmosphere-query-counter-diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
          diagnostic=await device.createComputePipelineAsync({label:'qa-atmosphere-query-counters',layout,compute:{module,entryPoint:built.entryPoint??'atmosphereMain'}});
          if(fixedSlots){
            for(const [name,code,entryPoint] of [['scalar',fixedStages.query,'qaAtmosphereScalarQueries'],['resolve',horizonRepair?fixedStages.fastResolve:fixedStages.resolve,'atmosphereMain'],
              ...(horizonRepair?[['repair',fixedStages.repair,'atmosphereMain']]:[])]){
              await save('atmosphere-query-'+name+'.wgsl',code);
              const pipeline=await device.createComputePipelineAsync({label:'qa-atmosphere-fixed-'+name,layout,
                compute:{module:device.createShaderModule({code}),entryPoint}});
              if(name==='scalar')queryPipeline=pipeline;else if(name==='repair')repairPipeline=pipeline;else resolvePipeline=pipeline;
            }
            tileScratch=device.createTexture({label:'qa-atmosphere-gather-throwaway',size:[512,320],format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING});
            if(horizonRepair){
              const probes=fixedStages.gather+`
@compute @workgroup_size(1) fn qaForceMissing(){
  let local=vec2u(192u,156u)-qaRequestGatherControl.tile.xy;
  let slot=(local.y*qaRequestGatherControl.tile.z+local.x)*12u;
  if (slot < arrayLength(&qaRequestGatherControl.records)) { qaRequestGatherControl.records[slot].reserved.w=0u; }
}
@compute @workgroup_size(1) fn qaForcePoison(){textureStore(fxColor,vec2i(192,156),vec4f(-8.0,-8.0,-8.0,1.0));}
`;
              for(const entryPoint of ['qaForceMissing','qaForcePoison']){
                const code=requestSelector.selectStageModuleSource(probes,entryPoint);await save(entryPoint+'.wgsl',code);
                const pipeline=await device.createComputePipelineAsync({label:'qa-horizon-'+entryPoint,layout,
                  compute:{module:device.createShaderModule({code}),entryPoint}});
                if(entryPoint==='qaForceMissing')forceMissing=pipeline;else forcePoison=pipeline;
              }
            }
          }
          if(scalarQueries){
            for(const [name,builder] of [['scalar',buildAtmosphereScalarQueryStage],['validate',buildAtmosphereScalarValidationStage]]){
              const stage=builder(candidateCode,{selector:requestSelector,tiled:true});
              await save('atmosphere-query-'+name+'.wgsl',stage.source);
              const pipeline=await device.createComputePipelineAsync({label:'qa-atmosphere-query-'+name,layout,
                compute:{module:device.createShaderModule({code:stage.source}),entryPoint:stage.entryPoint}});
              if(name==='scalar')queryPipeline=pipeline;else queryValidation=pipeline;
            }
          }
          if(boundedCooperative){
            counterTexture=device.createBuffer({size:512*320*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
            counterRead=device.createBuffer({size:512*320*4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
          }else if(gatherRequests){
            sampleContract={recordBytes:64,recordCount:gatherCapacity};
            if(tiledGather){
              tileOwner=createAtmosphereTiledGather({device,width:512,height:320,capacity:gatherCapacity,maxRequestsPerPixel:12,captureTileIndex});
              counterTexture=tileOwner.requests;counterRead=tileOwner.counters;sampleRead=tileOwner.records;
            }else{
            counterTexture=device.createBuffer({size:16+64*gatherCapacity,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
            counterRead=device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
            sampleRead=device.createBuffer({size:64*gatherCapacity,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
            }
          }else{
          counterTexture=device.createTexture({size:[512,320,4],format:'rgba32uint',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC});
          counterRead=device.createBuffer({size:512*320*4*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
          }
          if(attributeSamples){const size=sampleContract.recordBytes*sampleContract.recordCount;
            sampleBuffer=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
            sampleRead=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});}
          diagnosticGroup=device.createBindGroup({layout:extra,entries:[{binding:0,resource:gatherRequests||boundedCooperative?{buffer:counterTexture}:counterTexture.createView({dimension:'2d-array'})},
            ...(attributeSamples?[{binding:1,resource:{buffer:sampleBuffer}}]:[])]});
        }finally{const error=await device.popErrorScope();assert.equal(error,null,error?.message);}
      }
      owner=host.window.EngineWebGPUAerialComparison.create({device,
        createFieldOwner:()=>({dispose(){},encode({encoder,sceneBindGroup,views,viewWidth,viewHeight}){
          const group=device.createBindGroup({layout:candidate.getBindGroupLayout(1),entries:[
            ...[0,1,2,3].map(binding=>({binding,resource:views['gbufHit'+binding+'View']})),
            {binding:5,resource:views.fxColorView},{binding:9,resource:views.fxTempView},
          ]});
          candidateGroup=group;
          if(boundedCooperative){
            assert.equal(viewWidth,512);assert.equal(viewHeight,320);
            stageTimer?.beginCandidate(encoder);
            const pass=encoder.beginComputePass({label:'qa-bounded-cooperative-atmosphere'});
            try{pass.setPipeline(diagnostic);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);pass.setBindGroup(2,diagnosticGroup);
              pass.dispatchWorkgroups(Math.ceil(viewWidth/4),viewHeight,1);
            }finally{pass.end();}
            stageTimer?.endCandidate(encoder);return;
          }
          if(tiledGather){
            assert.equal(viewWidth,512);assert.equal(viewHeight,320);
            const gatherOutput=fixedSlots?device.createBindGroup({layout:candidate.getBindGroupLayout(1),entries:[
              ...[0,1,2,3].map(binding=>({binding,resource:views['gbufHit'+binding+'View']})),
              {binding:5,resource:tileScratch.createView()},{binding:9,resource:views.fxTempView}]}):group;
            stageTimer?.beginCandidate(encoder);
            tileOwner.encode({encoder,pipeline:diagnostic,sceneGroup:sceneBindGroup,outputGroup:gatherOutput,gatherGroup:diagnosticGroup,
              afterTile:scalarQueries||fixedSlots?({encoder,capacity,tile,index})=>{
                const force=horizonRepair&&armed==='sun-0-horizon-forced-repair'&&index===captureTileIndex;
                for(const pipeline of fixedSlots?[queryPipeline,...(force?[forceMissing]:[]),resolvePipeline,...(force?[forcePoison]:[]),...(horizonRepair?[repairPipeline]:[])]:[queryPipeline,queryValidation]){
                  const pass=encoder.beginComputePass({label:'qa-atmosphere-query-phase'});
                  try{pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);
                    pass.setBindGroup(2,diagnosticGroup);
                    if(pipeline===forceMissing||pipeline===forcePoison)pass.dispatchWorkgroups(1);
                    else if(pipeline===resolvePipeline||pipeline===repairPipeline)pass.dispatchWorkgroups(...tile.workgroups);
                    else pass.dispatchWorkgroups(Math.ceil(capacity/64),1,1);
                  }finally{pass.end();}
                }
              }:undefined});stageTimer?.endCandidate(encoder);return;
          }
          if(actorContext)stageTimer?.beginCandidate(encoder);
          const pass=encoder.beginComputePass({label:'qa-budget-private-output'});
          try{pass.setPipeline(diagnostic??candidate);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);
            if(attributeQueries)pass.setBindGroup(2,diagnosticGroup);
            pass.dispatchWorkgroups(Math.ceil(viewWidth/8),Math.ceil(viewHeight/8));}finally{pass.end();}
          if(actorContext)stageTimer?.endCandidate(encoder);
        }}),
        analyze(data){last={baseline:Buffer.from(data.baseline),candidate:Buffer.from(data.candidate)};
          return host.window.EngineHDRPairStats.analyze(data);},
      });
    },
    arm(name){assert.ok(owner&&!armed&&!promise);
      if(horizonRepair)assert.ok(['sun-0-horizon','sun-0-horizon-forced-repair'].includes(name),'Horizon repair QA admits only frozen mono horizon cases');
      if(boundedCooperative)assert.equal(name,'sun-0-horizon');
      if(measureStages){assert.ok(!stageTimer);stageTimer=createAtmosphereStageTiming({device,constants:{GPUBufferUsage,GPUMapMode}});}
      armed=name;promise=owner.request();
      if(boundedCooperative)device.queue.writeBuffer(counterTexture,0,new Uint32Array(512*320).fill(0xdeadbeef));
      if(gatherRequests){assert.ok(gatherEpoch<0xffffffff,'Gather epoch exhausted');
        if(tiledGather)tileOwner.arm(++gatherEpoch);
        else device.queue.writeBuffer(counterTexture,0,new Uint32Array([0,0,++gatherEpoch,0]));}
      if(attributeSamples)device.queue.writeBuffer(sampleBuffer,0,new Uint32Array(sampleContract.recordBytes*sampleContract.recordCount/4).fill(0xdeadbeef));},
    selectFrameVariant(value){assert.ok(owner&&!armed&&!promise);assert.ok(['canonical','candidate'].includes(value));frameVariant=value;},
    interceptEncoder(encoder){
      const self=this;
      return new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return descriptor=>{
          const pass=target.beginComputePass(descriptor);
          if(descriptor?.label!=='pro-atmosphere'||!armed&&frameVariant==='candidate')return pass;
          let activePipeline,scene,bufferGroup;
          return new Proxy(pass,{get(p,k){
            if(k==='setPipeline')return value=>{activePipeline=value;
              assert.strictEqual(value,candidate,'Only the observed atmosphere pipeline may be swapped');
              p.setPipeline(frameVariant==='canonical'?canonical:value);};
            if(k==='setBindGroup')return(index,value,...args)=>{if(index===0)scene=value;if(index===1)bufferGroup=value;p.setBindGroup(index,value,...args);};
            if(k==='end')return()=>{p.end();if(armed)self.encode(target,activePipeline,scene,bufferGroup);};
            const value=p[k];return typeof value==='function'?value.bind(p):value;
          }});
        };
        const value=target[key];return typeof value==='function'?value.bind(target):value;
      }});
    },
    encode(encoder,pipeline,sceneBindGroup,bufferGroup){
      assert.strictEqual(pipeline,candidate,'Capture actual bounded atmosphere, not another pass');
      const descriptor=groups.get(bufferGroup);assert.ok(descriptor);
      if(attributeSamples){const scene=groups.get(sceneBindGroup);assert.ok(scene);
        const uniform=scene.entries.find(e=>e.binding===0)?.resource;assert.ok(uniform?.buffer&&(uniform.offset??0)===0);
        sampledUniforms=uniformWrites.get(uniform.buffer);assert.ok(sampledUniforms?.length===496,'Capture actual bound frame UBO upload');}
      const byBinding=new Map(descriptor.entries.map(e=>[e.binding,e.resource]));
      assert.deepEqual([...byBinding.keys()].sort((a,b)=>a-b),[0,1,2,3,5,9]);
      const views=Object.fromEntries([0,1,2,3].map(i=>['gbufHit'+i+'View',byBinding.get(i)]));
      views.fxTempView=byBinding.get(9);
      const layout=candidate.getBindGroupLayout(1);
      canonicalGroup=candidateGroup=null;
      const comparisonEncoder=new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return descriptor=>{
          const pass=target.beginComputePass(stageTimer&&descriptor?.label==='aerial-comparison-canonical'?stageTimer.canonicalDescriptor(descriptor):descriptor);
          if(descriptor?.label!=='aerial-comparison-canonical')return pass;
          return new Proxy(pass,{get(p,k){
            if(k==='setBindGroup')return(index,value,...args)=>{if(index===1)canonicalGroup=value;p.setBindGroup(index,value,...args);};
            const value=p[k];return typeof value==='function'?value.bind(p):value;
          }});
        };
        const value=target[key];return typeof value==='function'?value.bind(target):value;
      }});
      stageTimer?.beginValidation();
      try{
      assert.equal(owner.encode({encoder:comparisonEncoder,canonicalPipeline:canonical,
        runtime:{producer:candidate,resolve:candidate,producerLayout:layout,resolveLayout:layout},sceneBindGroup,views,input:'fxTemp',
        targetWidth:512,targetHeight:320,viewWidth:512,viewHeight:320,viewOffsetX:0,
        metadata:{name:armed,mode:'same-frame-single-pass-budget-not-aerial-field',canonicalSha256:sha(originalCode),candidateSha256:sha(candidateCode)}}),true);
      if(boundedCooperative)encoder.copyBufferToBuffer(counterTexture,0,counterRead,0,512*320*4);
      else if(gatherRequests&&!tiledGather)encoder.copyBufferToBuffer(counterTexture,0,counterRead,0,16);
      else if(attributeQueries&&!gatherRequests)encoder.copyTextureToBuffer({texture:counterTexture},{buffer:counterRead,bytesPerRow:512*16,rowsPerImage:320},[512,320,4]);
      if(gatherRequests&&!tiledGather)encoder.copyBufferToBuffer(counterTexture,16,sampleRead,0,sampleContract.recordBytes*sampleContract.recordCount);
      else if(attributeSamples)encoder.copyBufferToBuffer(sampleBuffer,0,sampleRead,0,sampleContract.recordBytes*sampleContract.recordCount);
      stageTimer?.encodeReadback(comparisonEncoder);
      }catch(error){stageTimer?.discardEncoding();throw error;}
      if(pairedTiming){
        timing=createPairTiming({device,constants:{GPUBufferUsage,GPUMapMode}});
        timing.encode({encoder,canonicalPipeline:canonical,candidatePipeline:candidate,sceneBindGroup,
          canonicalBufferGroup:canonicalGroup,candidateBufferGroup:candidateGroup,width:512,height:320,
          dispatchesPerPass:armed.endsWith('-sky')?64:1});
      }
    },
    async afterSubmit(){
      if(!armed)return;
      assert.equal(owner.getStatus().state,'encoded','Armed comparison must reach the actual atmosphere boundary');
      owner.submitted();
      if(tiledGather)tileOwner.submitted();
      let report,timed,stageTimed;
      try{[report,timed,stageTimed]=await Promise.all([promise,timing?.afterSubmit(),stageTimer?.afterSubmit()]);}
      catch(error){
        if(error.capture){await save('pair-'+armed+'-failed.json',error.capture.report);
          if(error.capture.rawTimestamps)await save('pair-'+armed+'-failed.bin',error.capture.rawTimestamps);}
        await timing?.dispose();timing=null;armed=promise=last=null;
        throw error;
      }
      if(timed){await save('pair-'+armed+'.json',timed.report);await save('pair-'+armed+'.bin',timed.rawTimestamps);}
      if(stageTimed){if(boundedCooperative)stageTimed.report.includes='Single cooperative pass and empty boundary overhead; counter readback copy excluded';
        if(actorContext)stageTimed.report.includes='Single actor-context atmosphere pass and empty boundary overhead';
        await save('stage-times-'+armed+'.json',stageTimed.report);await save('stage-times-'+armed+'.bin',stageTimed.rawTimestamps);
        await stageTimer.dispose();stageTimer=null;}
      assert.ok(last);await save('hdr-'+armed+'-canonical.bin',last.baseline);await save('hdr-'+armed+'-candidate.bin',last.candidate);
      const byteExact=last.baseline.equals(last.candidate);
      const result={...report,raw:{canonicalSha256:sha(last.baseline),candidateSha256:sha(last.candidate)},
        ...(actorContext?{actorContext:{byteExact}}:{}),
        ...(attributeQueries?{queryAttribution:{byteExact,instrumentedSha256:sha(diagnosticSource),referenceSha256:sha(originalCode)}}:{})};
      if(boundedCooperative){
        const bytes=await readAtmosphereQaBuffer(counterRead,GPUMapMode.READ);await save('cooperative-queries-'+armed+'.bin',bytes);
        let sum=0,max=0;for(let at=0;at<bytes.length;at+=4){const count=bytes.readUInt32LE(at);assert.ok(count<=12,'Unwritten or invalid cooperative count');sum+=count;max=Math.max(max,count);}
        await save('cooperative-queries-'+armed+'.json',{width:512,height:320,sum,max,byteExact});
        assert.equal(sum,174572,'Retained query admission changed in frozen horizon case');
      }else if(tiledGather){
        const forcedRepair=horizonRepair&&armed==='sun-0-horizon-forced-repair';
        const control=await readAtmosphereQaBuffer(counterRead,GPUMapMode.READ),records=await readAtmosphereQaBuffer(sampleRead,GPUMapMode.READ);
        await save('request-tiles-'+armed+'.bin',control);
        if(scalarQueries||fixedSlots)await save('query-captured-tile-'+armed+'.bin',records);
        let admitted=0,overflow=0,index=0,firstStored=0,attempts=0,fallbacks=0;const tiles=[];
        for(const tile of tileOwner.plan){
          const at=index*32,count=control.readUInt32LE(at),dropped=control.readUInt32LE(at+4);
          assert.equal(control.readUInt32LE(at+8),gatherEpoch);
          const stats=control.readUInt32LE(at+12),tileAttempts=fixedSlots?stats>>>16:0,tileFallbacks=fixedSlots?stats&65535:0;
          if(fixedSlots){assert.equal(tileAttempts,count);assert.ok(tileFallbacks<=tileAttempts);attempts+=tileAttempts;fallbacks+=tileFallbacks;}
          else assert.equal(stats,0);
          assert.deepEqual([16,20,24,28].map(n=>control.readUInt32LE(at+n)),[tile.x,tile.y,tile.width,tile.height]);
          assert.equal(count,Math.min(count,gatherCapacity)+dropped);assert.ok(count<=tile.maxRequests,'Declared per-pixel request bound violated');
          if(index===captureTileIndex)firstStored=Math.min(count,gatherCapacity);
          admitted+=count;overflow+=dropped;tiles.push({index,count,overflow:dropped,...(fixedSlots?{attempts:tileAttempts,fallbacks:tileFallbacks}:{}),...tile});index++;
        }
        assert.equal(overflow,0,'Tiled request overflow cannot qualify complete capture');
        const firstTile=tiles[captureTileIndex],identities=new Set();
        const forcedSlot=((156-firstTile.y)*firstTile.width+192-firstTile.x)*12;
        let validRows=0,forcedSlotObserved=false;
        for(let slot=0;slot<(fixedSlots?gatherCapacity:firstStored);slot++){
          const at=slot*64,x=records.readUInt32LE(at+32),y=records.readUInt32LE(at+36),ordinal=records.readUInt32LE(at+48);
          if(fixedSlots&&(records.readUInt32LE(at+52)!==gatherEpoch||x<firstTile.x||x>=firstTile.x+firstTile.width||y<firstTile.y||y>=firstTile.y+firstTile.height))continue;
          if(horizonRepair&&records.readUInt32LE(at+44)!==0x41514752)continue;
          validRows++;
          assert.equal(records.readUInt32LE(at+52),gatherEpoch);assert.equal(records.readUInt32LE(at+44),0x41514752);
          assert.ok(x>=firstTile.x&&x<firstTile.x+firstTile.width&&y>=firstTile.y&&y<firstTile.y+firstTile.height);
          assert.ok((records.readUInt32LE(at+40)&0x7fffffff)<12);
          const key=[x,y,ordinal].join(':');assert.ok(!identities.has(key));identities.add(key);
          if(scalarQueries){assert.ok((records.readUInt32LE(at+40)>>>31)===1);
            assert.equal(records.readUInt32LE(at+60),gatherEpoch);assert.equal(records.readUInt32LE(at+12),records.readUInt32LE(at+56));}
          if(fixedSlots){assert.equal(((y-firstTile.y)*firstTile.width+x-firstTile.x)*12+ordinal,slot);
            assert.equal(records.readUInt32LE(at+60),forcedRepair&&slot===forcedSlot?0:gatherEpoch);
            if(forcedRepair&&slot===forcedSlot){
              assert.deepEqual([x,y,ordinal],[192,156,0]);
              assert.equal(records.readFloatLE(at+12),1,'Fast miss must mark repair');forcedSlotObserved=true;
            }}
        }
        if(scalarQueries||fixedSlots)assert.ok(firstStored>0,'Active query witness required');
        if(fixedSlots)assert.equal(validRows,firstStored);
        if(forcedRepair)assert.ok(forcedSlotObserved,'Forced repair record must be observed');
        await save('request-tiles-'+armed+'.json',{admitted,overflow,epoch:gatherEpoch,tiles,byteExact,scalarQueries,fixedSlots,horizonRepair,forcedRepair,attempts,fallbacks,captureTileIndex,queryCapacity,requestBufferBytes:tileOwner.plan.bufferBytes});
        await save('request-first-tile-'+armed+'.bin',fixedSlots?records:records.subarray(0,firstStored*64));
        if(fixedSlots)assert.equal(fallbacks,forcedRepair?1:0,'Fixed-slot qualification requires expected fallback count');
        tileOwner.complete();
      }else if(gatherRequests){
        const control=await readAtmosphereQaBuffer(counterRead,GPUMapMode.READ);
        const records=await readAtmosphereQaBuffer(sampleRead,GPUMapMode.READ);
        const admitted=control.readUInt32LE(0),overflow=control.readUInt32LE(4),stored=Math.min(admitted,gatherCapacity);
        assert.equal(control.readUInt32LE(8),gatherEpoch,'Stale gather header');
        assert.equal(control.readUInt32LE(12),0,'Invalid gather header');
        assert.equal(admitted,stored+overflow);
        const identities=new Set();
        for(let slot=0;slot<stored;slot++){
          const at=slot*64;assert.ok(records.readUInt32LE(at+32)<512&&records.readUInt32LE(at+36)<320);
          assert.ok(records.readUInt32LE(at+40)<12);assert.equal(records.readUInt32LE(at+44),0x41514752);
          assert.equal(records.readUInt32LE(at+52),gatherEpoch,'Stale gather request');
          const key=[records.readUInt32LE(at+32),records.readUInt32LE(at+36),records.readUInt32LE(at+48)].join(':');
          assert.ok(!identities.has(key),'Duplicate gather identity');identities.add(key);
        }
        await save('request-gather-'+armed+'.bin',records.subarray(0,stored*64));
        await save('request-gather-'+armed+'.json',{admitted,stored,overflow,capacity:gatherCapacity,epoch:gatherEpoch,uniqueIdentities:identities.size,byteExact});
      }else if(attributeQueries){
        const bytes=await readAtmosphereQaBuffer(counterRead,GPUMapMode.READ);
        await save('query-counters-'+armed+'.bin',bytes);
        const values=labels.map((label,index)=>{let sum=0,max=0,nonzeroPixels=0;
          const layer=Math.floor(index/4),channel=index%4;
          for(let p=0;p<512*320;p++){const n=bytes.readUInt32LE((layer*512*320+p)*16+channel*4);sum+=n;max=Math.max(max,n);if(n)nonzeroPixels++;}
          return {label,sum,max,nonzeroPixels};});
        await save('query-counters-'+armed+'.json',{width:512,height:320,layers:4,values,
          scope:'Instrumented query counts only, not timing or production activation'});
      }
      if(attributeSamples){
        const bytes=await readAtmosphereQaBuffer(sampleRead,GPUMapMode.READ);
        await save('query-samples-'+armed+'.bin',bytes);
        await save('query-uniforms-'+armed+'.bin',sampledUniforms);sampledUniforms=null;
      }
      reports.push(result);await save('hdr-'+armed+'.json',result);
      armed=promise=last=null;
      timing=null;
      assert.equal(report.analysis.status,'PASS','Stored HDR gate failed; raw failure evidence retained');
      if(attributeQueries)assert.ok(byteExact,'Instrumentation changed original HDR output bytes');
      if(actorContext)assert.ok(byteExact,'Actor context reuse changed original HDR output bytes');
    },
    async close(){try{await owner?.close();await timing?.dispose({discardUnsubmitted:true});assert.ok(!armed&&!promise,'No pending HDR capture at close');}
      finally{try{if(tileOwner){await device.queue.onSubmittedWorkDone();if(tileOwner.status().state==='submitted')tileOwner.complete();tileOwner.dispose();}
        else{sampleRead?.destroy();sampleBuffer?.destroy();counterRead?.destroy();counterTexture?.destroy();}}
        finally{tileScratch?.destroy();await stageTimer?.dispose({discardUnsubmitted:true});}}},
    reports(){return reports;},
  };
}
