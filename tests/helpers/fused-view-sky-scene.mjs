import {buildFusedViewSkyField} from '../../shaders/webgpu/fused-view-sky-field.mjs';
import {prepareFusedViewSkyRuntime,createFusedViewSkyField} from '../../rhi/fused-view-sky-field.mjs';
import {createFrameSourceVariant} from './frame-source-variant.mjs';
import {analyzeAtmosphereField} from './atmosphere-field-quality.mjs';

export async function retireFusedSceneResources({runner,flights,pendingProbe,field}){
  try{await runner.dispose();}
  finally{await Promise.allSettled([...flights]);
    try{pendingProbe?.buffer.destroy();}finally{await field.dispose();}}
}

export async function prepareFusedScene(state,onStatus){
  const {device,tap,sources,signal}=state;
  const bank=tap?.lastWorldArgs?.[1];
  if(!bank?.pipelines.specularSolarLighting)throw Error('Wait for complete reflection pipelines');
  if(!bank.aerialFieldEnabled){
    onStatus({preparing:'Accepted baseline aerial field; precision QA disables automatic admission'});
    await bank.prepareAerialField();signal?.throwIfAborted();bank.setAerialFieldEnabled(true);
    await new Promise((resolve,reject)=>{
      if(tap.handler){reject(Error('Frame hook already owned'));return;}
      const cleanup=()=>{if(tap.handler===observe)tap.handler=null;signal?.removeEventListener('abort',abort);};
      const abort=()=>{cleanup();reject(signal.reason??Error('Preparation aborted'));};
      const observe=values=>{try{const result=tap.invoke(values);if(!values[4]?.outputOnly){
        cleanup();if(values[1]!==bank)reject(Error('Source bank changed'));else resolve();}return result;
      }catch(error){cleanup();reject(error);throw error;}};
      tap.handler=observe;signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    });
  }
  const options=tap.lastWorldArgs[4];
  const aerial=bank.getAerialFieldRuntime(options?.aerialFieldView);
  if(!aerial)throw Error('Wait for admitted clear/dry aerial runtime');
  const sourceOf=p=>{const record=sources.get(p);if(!record)throw Error('Actual shader source missing');return record.code;};
  const selector=window.EngineWgslModuleSelector;
  const generated=buildFusedViewSkyField({directPrepare:selector.selectStageModuleSource(sourceOf(bank.pipelines.directPrepare),'directMain'),
    specularSolar:selector.selectStageModuleSource(sourceOf(bank.pipelines.specularSolarLighting),'specularMain'),
    aerialProducer:sourceOf(aerial.producer),functionRange:selector.functionRange,
    selectStageModuleSource:selector.selectStageModuleSource});
  const runtime=await prepareFusedViewSkyRuntime({device,sources:generated,pipelines:bank.pipelines,aerial,
    contracts:window.EngineWebGPUProPipelines.getProResourceContracts(),signal,onStatus});
  const field=createFusedViewSkyField({device,runtime});
  let runner,activeEncoder=null,probeRequested=false,pendingProbe=null,closed=false,disposal;
  const flights=new Set();let produced=0,probes=0;
  try{
    runner=await createFrameSourceVariant({device,context:{pipelines:bank.pipelines},sources,frameHook:tap,signal,onStatus,
      functionRange:window.EngineWgslModuleSelector.functionRange,analyzeField:analyzeAtmosphereField,
      transform:(code,range,id)=>id==='directPrepare'?generated.directPrepare:
        id==='specularSolarLighting'?generated.specularSolar:code,
      preparedPipelines:{directPrepare:runtime.directPrepare,specularSolarLighting:runtime.specularSolarLighting},
      invokeFrame(values,mode,delegate){
        if(mode==='full')return delegate(values);
        const [encoder,owner,scene,,originalOptions]=values;
        const current=owner.getAerialFieldRuntime?.(originalOptions.aerialFieldView);
        const {targetWidth,targetHeight}=tap.owner.state;
        const prepared=field.prepare({encoder,sceneBindGroup:scene,views:tap.owner.getProBufferViews(),slot:0,
          targetWidth,targetHeight,viewWidth:originalOptions.viewWidth??targetWidth,
          viewHeight:originalOptions.viewHeight??targetHeight,viewOffsetX:originalOptions.viewOffsetX??0,aerial:current});
        activeEncoder=encoder;
        const probe=probeRequested;probeRequested=false;
        if(probe){
          const f=prepared.fieldForInspection,row=Math.ceil(f.width*16/256)*256;
          const buffer=device.createBuffer({size:row*f.height,usage:1|8});
          device.queue.writeTexture({texture:f.texture},new Uint32Array(f.width*f.height*4).fill(0x7fc01111),
            {bytesPerRow:f.width*16},[f.width,f.height]);
          pendingProbe={buffer,row,width:f.width,height:f.height};probes++;
        }
        const next={...originalOptions,directStageEffects:prepared.directStageEffects,
          specularStageEffects:prepared.specularStageEffects,
          afterPrimaryTrace(value){
            originalOptions.afterPrimaryTrace?.(value);
            next.preparedAerialField=prepared.encodeProducer();produced++;
            if(probe){const f=prepared.fieldForInspection;
              encoder.copyTextureToBuffer({texture:f.texture},{buffer:pendingProbe.buffer,bytesPerRow:pendingProbe.row},[f.width,f.height]);}
          }};
        return delegate([...values.slice(0,4),next]);
      }});
  }catch(error){if(activeEncoder)field.abortFrame(activeEncoder);await field.dispose();throw error;}
  async function readProbe(capture){
    try{await capture.buffer.mapAsync(1);if(closed||signal?.aborted)return;
      const words=new Float32Array(capture.buffer.getMappedRange());
      let invalid=0,sky=0,surface=0,nonfinite=0,other=0;
      for(let y=0;y<capture.height;y++)for(let x=0;x<capture.width;x++){
        const i=y*capture.row/4+x*4,a=words[i+3];
        if(![words[i],words[i+1],words[i+2],a].every(Number.isFinite)){nonfinite++;continue;}
        if(a===-1)invalid++;else if(a>=-3&&a<=-2)sky++;else if(a>=0&&a<=1)surface++;else other++;
      }
      onStatus({fieldProbe:true,pass:sky>0&&surface>0&&nonfinite===0&&other===0,
        sky,surface,invalid,nonfinite,other,width:capture.width,height:capture.height,timingExcluded:true});
    }finally{capture.buffer.unmap();capture.buffer.destroy();}
  }
  return Object.freeze({
    setMode(mode){produced=0;probes=0;return runner.setMode(mode);},
    requestCompare:kind=>runner.requestCompare(kind),
    requestProbe(){if(probeRequested||pendingProbe)throw Error('Field probe busy');
      if(!runner.setMode('candidate'))throw Error('Candidate unavailable');probeRequested=true;},
    getStatus:()=>({...runner.getStatus(),produced,probes}),
    afterSubmit(){
      const encoder=activeEncoder,capture=pendingProbe;activeEncoder=null;pendingProbe=null;
      const tasks=[runner.afterSubmit()];if(encoder)tasks.push(field.afterSubmit(encoder));
      if(capture)tasks.push(readProbe(capture));
      const task=Promise.allSettled(tasks).then(results=>{const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;});
      flights.add(task);task.then(()=>flights.delete(task),()=>flights.delete(task));return task;
    },
    // Call only after the host discarded its unsubmitted encoder.
    dispose(){if(disposal)return disposal;closed=true;probeRequested=false;
      if(activeEncoder){field.abortFrame(activeEncoder);activeEncoder=null;}
      disposal=Promise.resolve().then(()=>retireFusedSceneResources({runner,flights,pendingProbe,field}))
        .finally(()=>{pendingProbe=null;});return disposal;},
  });
}
