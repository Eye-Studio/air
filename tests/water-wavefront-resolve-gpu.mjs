import {wavefrontResolveSource} from '../shaders/webgpu/water-nearest-wavefront-candidates.mjs';
import {createResolveCases,checkResolveResult,resolveExpected,resolveLimits} from './water-wavefront-resolve-fixture.mjs';

const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device,scopeOpen=false;const buffers=[],errors=[];
  const require=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();require(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    device.pushErrorScope('validation');scopeOpen=true;
    const module=device.createShaderModule({code:wavefrontResolveSource});
    const info=await module.getCompilationInfo();require(!info.messages.some(x=>x.type==='error'),JSON.stringify(info.messages));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'wavefrontResolveMain'}});
    function buffer(size,usage){const b=device.createBuffer({size,usage});buffers.push(b);return b;}
    const query=buffer(112,128|8),queue=buffer(80,128|8|4),candidate=buffer(192,128|8);
    const hits=buffer(96,128|4),admissions=buffer(96,128|4),expected=buffer(16,64|8),limits=buffer(16,64|8);
    const read=buffer(272,1|8);
    device.queue.writeBuffer(expected,0,Uint32Array.from(resolveExpected));
    device.queue.writeBuffer(limits,0,Uint32Array.from(resolveLimits));
    const groupFor=p=>device.createBindGroup({layout:p.getBindGroupLayout(0),entries:
      [query,queue,candidate,hits,admissions,expected,limits].map((b,binding)=>({binding,resource:{buffer:b}}))});
    const group=groupFor(pipeline);
    const cases=createResolveCases(),passed=[];
    async function dispatch(input,p=pipeline,g=group){
      device.queue.writeBuffer(query,0,input.query);device.queue.writeBuffer(queue,0,input.queue);
      device.queue.writeBuffer(candidate,0,input.candidates);
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(p);pass.setBindGroup(0,g);pass.dispatchWorkgroups(1);pass.end();
      encoder.copyBufferToBuffer(hits,0,read,0,96);encoder.copyBufferToBuffer(admissions,0,read,96,96);
      encoder.copyBufferToBuffer(queue,0,read,192,80);device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();await read.mapAsync(1);
      const words=new Uint32Array(read.getMappedRange().slice(0));read.unmap();
      checkResolveResult(input,words.subarray(0,24),words.subarray(24,48),words.subarray(48));
    }
    for(const input of cases){await dispatch(input);passed.push(input.name);}
    const mutations=[
      {name:'old link serial',before:'link.serial!=expected.y',after:'false'},
      {name:'old candidate serial',before:'any(candidate.ids.xyz!=vec3u(expected.xy,at+1u))',after:'false'},
      {name:'candidate counter mismatch',before:'candidate.hit.visits!=link.visits',after:'false'},
      {name:'unknown precise candidate',before:'hit.hit.visits=visits;hit.hit.tested=tested;',
        after:'hit.hit.visits=0u;hit.hit.tested=0u;',failure:/unknown defined word/},
      {name:'triangle stop before budget',before:'return q.counts.y==q.spec.w;',after:'return true;'},
    ];
    for(const mutation of mutations){
      require(wavefrontResolveSource.split(mutation.before).length===2,'Mutation seam');
      const code=wavefrontResolveSource.replace(mutation.before,mutation.after);
      const mutant=await device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code}),entryPoint:'wavefrontResolveMain'}});
      let rejected=false;
      try{await dispatch(cases.find(x=>x.name===mutation.name),mutant,groupFor(mutant));}
      catch(error){require((mutation.failure??/state\/fallback marker/).test(error.message),`Unexpected mutant failure: ${error.message}`);rejected=true;}
      require(rejected,`Undetected guard mutation: ${mutation.name}`);
    }
    const validation=await device.popErrorScope();scopeOpen=false;require(!validation,validation?.message);
    require(!errors.length,errors.join('\n'));
    output.textContent=JSON.stringify({passed:true,cases:passed.length,caseNames:passed,mutantsRejected:mutations.map(x=>x.name),
      adapter:{vendor:adapter.info?.vendor,architecture:adapter.info?.architecture,description:adapter.info?.description},
      scope:'Actual shared resolver only; synthetic authenticated contexts, not auth/collector/exact fallback execution or live quality',errors},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{
    if(device){if(scopeOpen)await device.popErrorScope().catch(()=>{});await device.queue.onSubmittedWorkDone().catch(()=>{});
      for(const b of buffers)b.destroy();device.destroy();}
    button.disabled=false;
  }
};
