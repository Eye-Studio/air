import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

/** QA-only private-output comparison at the actual atmosphere encoder boundary.
 * Reuses the existing poison/map/fence owner, NOT its aerial approximation.
 * Neither alternative replaces the displayed target or the scene resources.
 */
export function createAtmosphereBudgetHDR({save}){
  const modules=new WeakMap(),groups=new WeakMap();
  let originalCode,candidateCode,candidate,pipelineLayout,canonical,device,owner,armed,promise,last;
  const reports=[];
  const sha=s=>createHash('sha256').update(s).digest('hex');
  return {
    install(host){
      const api=host.window.EngineAtmosphereQueryBudget;assert.equal(typeof api?.build,'function');
      host.window.EngineAtmosphereQueryBudget={...api,build(source,budget){
        const code=api.build(source,budget);
        assert.ok(!originalCode||originalCode===source,'One current immutable atmosphere source');
        originalCode=source;return code;
      }};
    },
    module(module,descriptor){modules.set(module,descriptor.code);},
    pipeline(pipeline,descriptor){
      const code=modules.get(descriptor.compute?.module);
      if(code?.includes('fn integrateAtmosphereSegmentBounded(')){
        assert.ok(!candidate||candidate===pipeline);candidate=pipeline;candidateCode=code;pipelineLayout=descriptor.layout;
      }
    },
    group(group,descriptor){groups.set(group,descriptor);},
    async prepare(gpu,host){
      device=gpu;assert.ok(candidate&&originalCode&&candidateCode&&pipelineLayout);
      await save('budget-canonical-atmosphere.wgsl',originalCode);await save('budget-candidate-atmosphere.wgsl',candidateCode);
      device.pushErrorScope('validation');
      try{
        const module=device.createShaderModule({label:'qa-canonical-atmosphere',code:originalCode});
        canonical=await device.createComputePipelineAsync({label:'qa-canonical-atmosphere',layout:pipelineLayout,
          compute:{module,entryPoint:'atmosphereMain'}});
      }finally{const error=await device.popErrorScope();assert.equal(error,null,error?.message);}
      owner=host.window.EngineWebGPUAerialComparison.create({device,
        createFieldOwner:()=>({dispose(){},encode({encoder,sceneBindGroup,views,viewWidth,viewHeight}){
          const group=device.createBindGroup({layout:candidate.getBindGroupLayout(1),entries:[
            ...[0,1,2,3].map(binding=>({binding,resource:views['gbufHit'+binding+'View']})),
            {binding:5,resource:views.fxColorView},{binding:9,resource:views.fxTempView},
          ]});
          const pass=encoder.beginComputePass({label:'qa-budget-private-output'});
          try{pass.setPipeline(candidate);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);
            pass.dispatchWorkgroups(Math.ceil(viewWidth/8),Math.ceil(viewHeight/8));}finally{pass.end();}
        }}),
        analyze(data){last={baseline:Buffer.from(data.baseline),candidate:Buffer.from(data.candidate)};
          return host.window.EngineHDRPairStats.analyze(data);},
      });
    },
    arm(name){assert.ok(owner&&!armed&&!promise);armed=name;promise=owner.request();},
    interceptEncoder(encoder){
      const self=this;
      return new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return descriptor=>{
          const pass=target.beginComputePass(descriptor);
          if(descriptor?.label!=='pro-atmosphere'||!armed)return pass;
          let activePipeline,scene,bufferGroup;
          return new Proxy(pass,{get(p,k){
            if(k==='setPipeline')return value=>{activePipeline=value;p.setPipeline(value);};
            if(k==='setBindGroup')return(index,value,...args)=>{if(index===0)scene=value;if(index===1)bufferGroup=value;p.setBindGroup(index,value,...args);};
            if(k==='end')return()=>{p.end();self.encode(target,activePipeline,scene,bufferGroup);};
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
      assert.equal(owner.encode({encoder,canonicalPipeline:canonical,
        runtime:{producer:candidate,resolve:candidate,producerLayout:layout,resolveLayout:layout},sceneBindGroup,views,input:'fxTemp',
        targetWidth:512,targetHeight:320,viewWidth:512,viewHeight:320,viewOffsetX:0,
        metadata:{name:armed,mode:'same-frame-single-pass-budget-not-aerial-field',canonicalSha256:sha(originalCode),candidateSha256:sha(candidateCode)}}),true);
    },
    async afterSubmit(){
      if(!armed)return;
      assert.equal(owner.getStatus().state,'encoded','Armed comparison must reach the actual atmosphere boundary');
      owner.submitted();
      const report=await promise;
      assert.ok(last);await save('hdr-'+armed+'-canonical.bin',last.baseline);await save('hdr-'+armed+'-candidate.bin',last.candidate);
      const result={...report,raw:{canonicalSha256:sha(last.baseline),candidateSha256:sha(last.candidate)}};
      reports.push(result);await save('hdr-'+armed+'.json',result);
      armed=promise=last=null;
      assert.equal(report.analysis.status,'PASS','Stored HDR gate failed; raw failure evidence retained');
    },
    async close(){await owner?.close();assert.ok(!armed&&!promise,'No pending HDR capture at close');},
    reports(){return reports;},
  };
}
