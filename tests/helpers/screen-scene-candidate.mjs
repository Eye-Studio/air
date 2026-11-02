import {analyzeScreenReflectionField} from './screen-reflection-quality.mjs';

const stageFiles={specularPrepare:'specular-prepare.wgsl',specularExpand:'specular-expand.wgsl',
  specularLighting:'specular-lighting.wgsl',specularSolarLighting:'specular-solar-lighting.wgsl',
  specularCompose:'specular-compose.wgsl'};
const digest=async code=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(code))),x=>x.toString(16).padStart(2,'0')).join('');

export async function prepareScreenSceneCandidate(state,show,{createVariant}={}){
  const {device,tap,sources}=state,signal=state.abort.signal;
  if(!device||!tap?.lastWorldArgs)throw Error('Actual world dispatch unavailable');
  const owner=tap.lastWorldArgs[1],bank=owner.pipelines;
  const fixture=await(await fetch('/tests/screen-reflection-fixture.json',{cache:'no-store'})).json();
  const attestations=[];
  for(const [id,file]of Object.entries(stageFiles)){
    const record=sources.get(bank[id]);if(!record)throw Error('Actual source missing: '+id);
    const actual=await digest(record.code),expected=fixture.originalStages[file];
    attestations.push({id,actual,expected});
    if(actual!==expected)throw Error('Actual shader profile mismatch: '+JSON.stringify(attestations));
  }
  const original=fixture.productionPair.find(p=>p.name==='original');
  const candidate=fixture.productionPair.find(p=>p.name==='candidate');
  if(await digest(candidate.code)!==candidate.sha256||await digest(fixture.diagnostic.code)!==fixture.diagnostic.sha256)
    throw Error('Candidate or diagnostic source SHA mismatch');
  signal.throwIfAborted();show({compiling:'geometry diagnostic',attestations});
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:fixture.diagnostic.code,label:'screen-geometry-diagnostic'});
  const scope=device.popErrorScope(),info=await module.getCompilationInfo(),error=await scope;
  if(error||info.messages.some(m=>m.type==='error'))throw Error(error?.message||JSON.stringify(info.messages));
  const layout=device.createBindGroupLayout({entries:[{binding:2,visibility:4,storageTexture:{format:'rgba32float',access:'write-only'}}]});
  device.pushErrorScope('validation');
  const compilation=device.createComputePipelineAsync({label:'screen-geometry-diagnostic',
    layout:device.createPipelineLayout({bindGroupLayouts:[bank.specularPrepare.getBindGroupLayout(0),
      bank.specularPrepare.getBindGroupLayout(1),layout]}),compute:{module,entryPoint:'specularMain'}});
  const pipelineScope=device.popErrorScope();let pipeline,validation;
  try{pipeline=await compilation;}finally{validation=await pipelineScope;}
  if(validation)throw Error(validation.message);signal.throwIfAborted();
  let last=null,geometry=null,comparisonCount=0,closed=false,geometryFailure=null,diagnosticFrames=0;
  const pending=[],flights=new Set(),publish=value=>{
    if(!geometryFailure||!last?.comparison)last=value;
    show({source:last,geometry,diagnosticFrames,...(geometryFailure?{disabled:true,error:geometryFailure}:{})});
  };
  const createFrameSourceVariant=createVariant??(await import('./frame-source-variant.mjs?revision='+Date.now())).createFrameSourceVariant;
  const variant=await createFrameSourceVariant({device,context:{pipelines:bank,options:{stages:[]}},
    sources,frameHook:tap,signal,functionRange:window.EngineWgslModuleSelector.functionRange,
    transform:code=>code===original.code?candidate.code:code,analyzeField:analyzeScreenReflectionField,onStatus:publish});
  function failGeometry(error){
    geometryFailure=String(error?.message??error);variant.fail(error);
    show({source:last,geometry,diagnosticFrames,disabled:true,error:geometryFailure});
  }
  const release=c=>{c.buffer?.unmap();c.buffer?.destroy();c.texture?.destroy();};
  function afterWorld(args){
    if(closed||args[4]?.outputOnly)return;
    const count=variant.getStatus().sourceFrames.comparison;
    if(count<=comparisonCount){comparisonCount=count;return;}comparisonCount=count;
    const [encoder,,scene,effects]=args,{targetWidth:width,targetHeight:height}=tap.owner.state;
    const row=Math.ceil(width*16/256)*256;
    const capture={texture:null,buffer:null,row,width,height,count};pending.push(capture);
    try{
    const texture=capture.texture=device.createTexture({size:[width,height],format:'rgba32float',usage:8|1|2});
    const buffer=capture.buffer=device.createBuffer({size:row*height,usage:1|8});
    device.queue.writeTexture({texture},new Float32Array(width*height*4).fill(NaN),{bytesPerRow:width*16},[width,height]);
    device.queue.writeBuffer(buffer,0,new Uint32Array(row*height/4).fill(0x7fc01234));
    const group=device.createBindGroup({layout,entries:[{binding:2,resource:texture.createView()}]});
    const pass=encoder.beginComputePass({label:'screen-geometry-diagnostic-excluded-from-cost'});
    try{pass.setPipeline(pipeline);pass.setBindGroup(0,scene);pass.setBindGroup(1,effects.specular);
      pass.setBindGroup(2,group);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}finally{pass.end();}
    encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:row},[width,height]);
    diagnosticFrames++;
    }catch(error){pending.splice(pending.indexOf(capture),1);release(capture);failGeometry(error);throw error;}
  }
  async function readGeometry(){
    const captures=pending.splice(0);
    try{if(!captures.length)return;await device.queue.onSubmittedWorkDone();
      for(const c of captures){await c.buffer.mapAsync(1);const data=new Float32Array(c.buffer.getMappedRange());
        const counts={skipped:0,accepted:0,fallback:0,wrongWorldClass:0,invalid:0};let maxNormalizedError=0,sumNormalizedError=0;
        for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
          const n=y*c.row/4+x*4,status=data[n];
          if(![0,1,2,3].includes(status)||![data[n+1],data[n+2],data[n+3]].every(Number.isFinite)){counts.invalid++;continue;}
          counts[['skipped','accepted','fallback','wrongWorldClass'][status]]++;
          if(status===1||status===3){maxNormalizedError=Math.max(maxNormalizedError,data[n+3]);sumNormalizedError+=data[n+3];}
        }
        geometry={width:c.width,height:c.height,comparison:c.count,counts,maxNormalizedError,
          meanNormalizedError:sumNormalizedError/Math.max(1,counts.accepted+counts.wrongWorldClass),
          pass:counts.invalid===0&&counts.wrongWorldClass===0&&maxNormalizedError<=1,
          diagnosticSHA256:fixture.diagnostic.sha256,timingExcluded:true,
          scope:'Actual same-frame rays recomputed from original Prepare policy; accepted screen hits compared with canonical world trace. Not timed candidate shader'};
        c.buffer.unmap();
        if(!geometry.pass)failGeometry(Error('Actual screen geometry gate failed'));
        else show({source:last,geometry,diagnosticFrames});
      }
    }catch(error){failGeometry(error);throw error;}
    finally{for(const c of captures)release(c);}
  }
  function afterSubmit(){
    const task=Promise.allSettled([variant.afterSubmit(),readGeometry()]).then(results=>{
      const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
    });flights.add(task);
    task.then(()=>flights.delete(task),()=>flights.delete(task));return task;
  }
  return {afterWorld,afterSubmit,setMode:mode=>{const changed=variant.setMode(mode);if(changed)comparisonCount=0;return changed;},
    requestCompare:kind=>variant.requestCompare(kind),getStatus:()=>({source:variant.getStatus(),geometry,diagnosticFrames,geometryFailure}),
    async dispose(){closed=true;await variant.dispose();await Promise.allSettled([...flights]);
      await device.queue.onSubmittedWorkDone();for(const c of pending.splice(0))release(c);}};
}
