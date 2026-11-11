import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {create as createPairTiming} from './atmosphere-budget-pair-timing.mjs';
import {buildAtmosphereQueryCounters} from './atmosphere-query-counters.mjs';

/** QA-only private-output comparison at the actual atmosphere encoder boundary.
 * Reuses the existing poison/map/fence owner, NOT its aerial approximation.
 * Neither alternative replaces the displayed target or the scene resources.
 */
export function createAtmosphereBudgetHDR({save,pairedTiming=false,reuseQuadrature=false,attributeQueries=false}){
  assert.equal(typeof pairedTiming,'boolean');
  assert.equal(typeof reuseQuadrature,'boolean');
  assert.equal(typeof attributeQueries,'boolean');assert.ok(!attributeQueries||!pairedTiming&&!reuseQuadrature);
  const modules=new WeakMap(),groups=new WeakMap();
  let originalCode,candidateCode,candidate,pipelineLayout,canonical,device,owner,armed,promise,last;
  let timing,canonicalGroup,candidateGroup;
  let diagnostic,diagnosticGroup,counterTexture,counterRead,labels,diagnosticSource;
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
        const built=buildAtmosphereQueryCounters(candidateCode,{selector:host.window.EngineWgslModuleSelector});labels=built.labels;diagnosticSource=built.source;
        await save('atmosphere-query-counters.wgsl',built.source);await save('atmosphere-query-counter-labels.json',labels);
        device.pushErrorScope('validation');
        try{
          const extra=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,
            storageTexture:{access:'write-only',format:'rgba32uint',viewDimension:'2d-array'}}]});
          const layout=device.createPipelineLayout({bindGroupLayouts:[candidate.getBindGroupLayout(0),candidate.getBindGroupLayout(1),extra]});
          const module=device.createShaderModule({label:'qa-atmosphere-query-counters',code:built.source});
          const info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
          await save('atmosphere-query-counter-diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
          diagnostic=await device.createComputePipelineAsync({label:'qa-atmosphere-query-counters',layout,compute:{module,entryPoint:'atmosphereMain'}});
          counterTexture=device.createTexture({size:[512,320,4],format:'rgba32uint',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC});
          counterRead=device.createBuffer({size:512*320*4*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
          diagnosticGroup=device.createBindGroup({layout:extra,entries:[{binding:0,resource:counterTexture.createView({dimension:'2d-array'})}]});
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
    arm(name){assert.ok(owner&&!armed&&!promise);armed=name;promise=owner.request();},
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
      if(attributeQueries)encoder.copyTextureToBuffer({texture:counterTexture},{buffer:counterRead,bytesPerRow:512*16,rowsPerImage:320},[512,320,4]);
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
      if(attributeQueries){
        await counterRead.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(counterRead.getMappedRange().slice(0));counterRead.unmap();
        await save('query-counters-'+armed+'.bin',bytes);
        const values=labels.map((label,index)=>{let sum=0,max=0,nonzeroPixels=0;
          const layer=Math.floor(index/4),channel=index%4;
          for(let p=0;p<512*320;p++){const n=bytes.readUInt32LE((layer*512*320+p)*16+channel*4);sum+=n;max=Math.max(max,n);if(n)nonzeroPixels++;}
          return {label,sum,max,nonzeroPixels};});
        await save('query-counters-'+armed+'.json',{width:512,height:320,layers:4,values,
          scope:'Instrumented query counts only, not timing or production activation'});
      }
      reports.push(result);await save('hdr-'+armed+'.json',result);
      armed=promise=last=null;
      timing=null;
      assert.equal(report.analysis.status,'PASS','Stored HDR gate failed; raw failure evidence retained');
      if(attributeQueries)assert.ok(byteExact,'Instrumentation changed original HDR output bytes');
    },
    async close(){try{await owner?.close();await timing?.dispose({discardUnsubmitted:true});assert.ok(!armed&&!promise,'No pending HDR capture at close');}
      finally{counterRead?.destroy();counterTexture?.destroy();}},
    reports(){return reports;},
  };
}
