import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {create as createPairTiming} from './atmosphere-budget-pair-timing.mjs';
import {buildAtmosphereQueryCounters} from './atmosphere-query-counters.mjs';
import {buildAtmosphereQuerySamples} from './atmosphere-query-samples.mjs';
import {buildAtmosphereRequestGather} from './atmosphere-request-gather.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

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
export function createAtmosphereBudgetHDR({save,pairedTiming=false,reuseQuadrature=false,attributeQueries=false,attributeSamples=false,gatherRequests=false}){
  assert.equal(typeof pairedTiming,'boolean');
  assert.equal(typeof reuseQuadrature,'boolean');
  assert.equal(typeof attributeQueries,'boolean');assert.ok(!attributeQueries||!pairedTiming&&!reuseQuadrature);
  assert.equal(typeof attributeSamples,'boolean');assert.ok(!attributeSamples||attributeQueries);
  assert.equal(typeof gatherRequests,'boolean');assert.ok(!gatherRequests||attributeQueries&&!attributeSamples);
  const gatherCapacity=4096;
  let gatherEpoch=0;
  const requestSelector=gatherRequests?gatherSelector():null;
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
      await save('budget-canonical-atmosphere.wgsl',originalCode);await save('budget-candidate-atmosphere.wgsl',candidateCode);
      device.pushErrorScope('validation');
      try{
        const module=device.createShaderModule({label:'qa-canonical-atmosphere',code:originalCode});
        canonical=await device.createComputePipelineAsync({label:'qa-canonical-atmosphere',layout:pipelineLayout,
          compute:{module,entryPoint:'atmosphereMain'}});
      }finally{const error=await device.popErrorScope();assert.equal(error,null,error?.message);}
      if(attributeQueries){
        const built=(gatherRequests?buildAtmosphereRequestGather:attributeSamples?buildAtmosphereQuerySamples:buildAtmosphereQueryCounters)(candidateCode,{selector:requestSelector??host.window.EngineWgslModuleSelector});labels=built.labels;diagnosticSource=built.source;
        if(attributeSamples){sampleContract={recordBytes:built.recordBytes,recordCount:built.recordCount,returnClasses:built.returnClasses};await save('atmosphere-query-sample-contract.json',sampleContract);}
          await save('atmosphere-query-counters.wgsl',built.source);await save('atmosphere-query-counter-labels.json',labels??[]);
        device.pushErrorScope('validation');
        try{
          const extra=device.createBindGroupLayout({entries:gatherRequests?[{binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage',minBindingSize:80}}]:[{binding:0,visibility:GPUShaderStage.COMPUTE,
            storageTexture:{access:'write-only',format:'rgba32uint',viewDimension:'2d-array'}},
            ...(attributeSamples?[{binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage',minBindingSize:128}}]:[])]});
          const layout=device.createPipelineLayout({bindGroupLayouts:[candidate.getBindGroupLayout(0),candidate.getBindGroupLayout(1),extra]});
          const module=device.createShaderModule({label:'qa-atmosphere-query-counters',code:built.source});
          const info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
          await save('atmosphere-query-counter-diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
          diagnostic=await device.createComputePipelineAsync({label:'qa-atmosphere-query-counters',layout,compute:{module,entryPoint:'atmosphereMain'}});
          if(gatherRequests){
            sampleContract={recordBytes:64,recordCount:gatherCapacity};
            counterTexture=device.createBuffer({size:16+64*gatherCapacity,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
            counterRead=device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
            sampleRead=device.createBuffer({size:64*gatherCapacity,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
          }else{
          counterTexture=device.createTexture({size:[512,320,4],format:'rgba32uint',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC});
          counterRead=device.createBuffer({size:512*320*4*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
          }
          if(attributeSamples){const size=sampleContract.recordBytes*sampleContract.recordCount;
            sampleBuffer=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
            sampleRead=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});}
          diagnosticGroup=device.createBindGroup({layout:extra,entries:[{binding:0,resource:gatherRequests?{buffer:counterTexture}:counterTexture.createView({dimension:'2d-array'})},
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
          const pass=encoder.beginComputePass({label:'qa-budget-private-output'});
          try{pass.setPipeline(diagnostic??candidate);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);
            if(attributeQueries)pass.setBindGroup(2,diagnosticGroup);
            pass.dispatchWorkgroups(Math.ceil(viewWidth/8),Math.ceil(viewHeight/8));}finally{pass.end();}
        }}),
        analyze(data){last={baseline:Buffer.from(data.baseline),candidate:Buffer.from(data.candidate)};
          return host.window.EngineHDRPairStats.analyze(data);},
      });
    },
    arm(name){assert.ok(owner&&!armed&&!promise);armed=name;promise=owner.request();
      if(gatherRequests){assert.ok(gatherEpoch<0xffffffff,'Gather epoch exhausted');
        device.queue.writeBuffer(counterTexture,0,new Uint32Array([0,0,++gatherEpoch,0]));}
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
          const pass=target.beginComputePass(descriptor);
          if(descriptor?.label!=='aerial-comparison-canonical')return pass;
          return new Proxy(pass,{get(p,k){
            if(k==='setBindGroup')return(index,value,...args)=>{if(index===1)canonicalGroup=value;p.setBindGroup(index,value,...args);};
            const value=p[k];return typeof value==='function'?value.bind(p):value;
          }});
        };
        const value=target[key];return typeof value==='function'?value.bind(target):value;
      }});
      assert.equal(owner.encode({encoder:comparisonEncoder,canonicalPipeline:canonical,
        runtime:{producer:candidate,resolve:candidate,producerLayout:layout,resolveLayout:layout},sceneBindGroup,views,input:'fxTemp',
        targetWidth:512,targetHeight:320,viewWidth:512,viewHeight:320,viewOffsetX:0,
        metadata:{name:armed,mode:'same-frame-single-pass-budget-not-aerial-field',canonicalSha256:sha(originalCode),candidateSha256:sha(candidateCode)}}),true);
      if(gatherRequests)encoder.copyBufferToBuffer(counterTexture,0,counterRead,0,16);
      else if(attributeQueries)encoder.copyTextureToBuffer({texture:counterTexture},{buffer:counterRead,bytesPerRow:512*16,rowsPerImage:320},[512,320,4]);
      if(gatherRequests)encoder.copyBufferToBuffer(counterTexture,16,sampleRead,0,sampleContract.recordBytes*sampleContract.recordCount);
      else if(attributeSamples)encoder.copyBufferToBuffer(sampleBuffer,0,sampleRead,0,sampleContract.recordBytes*sampleContract.recordCount);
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
      let report,timed;
      try{[report,timed]=await Promise.all([promise,timing?.afterSubmit()]);}
      catch(error){
        if(error.capture){await save('pair-'+armed+'-failed.json',error.capture.report);
          if(error.capture.rawTimestamps)await save('pair-'+armed+'-failed.bin',error.capture.rawTimestamps);}
        await timing?.dispose();timing=null;armed=promise=last=null;
        throw error;
      }
      if(timed){await save('pair-'+armed+'.json',timed.report);await save('pair-'+armed+'.bin',timed.rawTimestamps);}
      assert.ok(last);await save('hdr-'+armed+'-canonical.bin',last.baseline);await save('hdr-'+armed+'-candidate.bin',last.candidate);
      const byteExact=last.baseline.equals(last.candidate);
      const result={...report,raw:{canonicalSha256:sha(last.baseline),candidateSha256:sha(last.candidate)},
        ...(attributeQueries?{queryAttribution:{byteExact,instrumentedSha256:sha(diagnosticSource),referenceSha256:sha(originalCode)}}:{})};
      if(gatherRequests){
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
    },
    async close(){try{await owner?.close();await timing?.dispose({discardUnsubmitted:true});assert.ok(!armed&&!promise,'No pending HDR capture at close');}
      finally{sampleRead?.destroy();sampleBuffer?.destroy();counterRead?.destroy();counterTexture?.destroy();}},
    reports(){return reports;},
  };
}
