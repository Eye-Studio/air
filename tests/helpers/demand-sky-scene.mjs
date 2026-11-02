import {createFrameSourceVariant} from './frame-source-variant.mjs';
import {analyzeAtmosphereField} from './atmosphere-field-quality.mjs';

export async function prepareDemandScene(state,onStatus){
  const revision=new URL(import.meta.url).searchParams.get('revision')??'1';
  const [{buildDemandSkyField},{prepareDemandSkyRuntime,createDemandSkyField}]=await Promise.all([
    import('../../shaders/webgpu/demand-sky-field.mjs?revision='+encodeURIComponent(revision)),
    import('../../rhi/demand-sky-field.mjs?revision='+encodeURIComponent(revision))]);
  const {device,tap,sources,signal}=state;signal?.throwIfAborted();
  const bank=tap?.lastWorldArgs?.[1];if(!bank?.pipelines.specularSolarLighting)throw Error('Wait for full reflections');
  // Precision QA disables automatic aerial selection. Explicitly admit the
  // accepted baseline in BOTH arms, then observe its real current coverage.
  if(!bank.aerialFieldEnabled){onStatus({preparing:'Accepted baseline aerial field'});
    await bank.prepareAerialField();signal?.throwIfAborted();bank.setAerialFieldEnabled(true);
    await new Promise((resolve,reject)=>{
      if(tap.handler){reject(Error('Frame hook owned'));return;}
      const cleanup=()=>{if(tap.handler===observe)tap.handler=null;signal?.removeEventListener('abort',abort);};
      const abort=()=>{cleanup();reject(signal.reason??Error('Preparation aborted'));};
      const observe=values=>{try{const result=tap.invoke(values);if(!values[4]?.outputOnly){cleanup();
        if(values[1]!==bank)reject(Error('Source bank changed'));else resolve();}return result;
      }catch(error){cleanup();reject(error);throw error;}};
      tap.handler=observe;signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    });
  }
  if(!bank.getAerialFieldRuntime(tap.lastWorldArgs[4]?.aerialFieldView))throw Error('Actual baseline aerial view not admitted');
  const selector=window.EngineWgslModuleSelector;
  const codeOf=(p,entry)=>{const record=sources.get(p);if(!record)throw Error('Actual source missing');
    return selector.selectStageModuleSource(record.code,entry);};
  const generated=buildDemandSkyField({directPrepare:codeOf(bank.pipelines.directPrepare,'directMain'),
    specularSolar:codeOf(bank.pipelines.specularSolarLighting,'specularMain'),...selector});
  const runtime=await prepareDemandSkyRuntime({device,sources:generated,pipelines:bank.pipelines,
    contracts:window.EngineWebGPUProPipelines.getProResourceContracts(),signal,onStatus});
  signal?.throwIfAborted();
  if(tap.lastWorldArgs?.[1]!==bank||bank.pipelines.directPrepare!==runtime.originals.direct
      ||bank.pipelines.specularSolarLighting!==runtime.originals.specular)
    throw Error('Source bank changed during demand sky preparation');
  const field=createDemandSkyField({device,runtime});
  let runner,activeEncoder=null,closed=false,disposal,probeRequested=false,pendingProbe=null;
  let framesProduced=0,tileProduces=0,probes=0;const flights=new Set();
  try{runner=await createFrameSourceVariant({device,context:{pipelines:bank.pipelines},sources,frameHook:tap,signal,onStatus,
    functionRange:selector.functionRange,analyzeField:analyzeAtmosphereField,
    transform:(code,range,id)=>id==='directPrepare'?generated.directPrepare:id==='specularSolarLighting'?generated.specularSolar:code,
    preparedPipelines:{directPrepare:runtime.directPrepare,specularSolarLighting:runtime.specularSolarLighting},
    invokeFrame(values,mode,delegate){if(mode==='full')return delegate(values);
      const [encoder,owner,scene,,original]=values;
      if(original.specularStageObserver)throw Error('Specular stage hook already owned');
      if(!owner.getAerialFieldRuntime(original.aerialFieldView))throw Error('Baseline aerial admission changed');
      const {targetWidth,targetHeight}=tap.owner.state;
      const prepared=field.prepare({encoder,sceneBindGroup:scene,views:tap.owner.getProBufferViews(),slot:0,
        targetWidth,targetHeight,viewWidth:original.viewWidth??targetWidth,
        viewHeight:original.viewHeight??targetHeight,viewOffsetX:original.viewOffsetX??0});activeEncoder=encoder;
      const probe=probeRequested;probeRequested=false;
      if(probe){const f=prepared.fieldForInspection,row=f.width*16;
        const buffers=[device.createBuffer({size:row*f.height,usage:9}),device.createBuffer({size:f.width*f.height*4,usage:9})];
        pendingProbe={buffers,row,width:f.width,height:f.height};probes++;
        device.queue.writeTexture({texture:f.texture},new Uint32Array(f.width*f.height*4).fill(0x7fc01111),{bytesPerRow:row},[f.width,f.height]);
        device.queue.writeBuffer(f.flags,0,new Uint32Array(f.width*f.height).fill(0xdeadbeef));}
      const next={...original,directStageEffects:prepared.directStageEffects,specularStageEffects:prepared.specularStageEffects,
        afterPrimaryTrace(value){original.afterPrimaryTrace?.(value);prepared.encodePrimary();},
        specularStageObserver:{stageId:'specularExpand',encode(value){prepared.stageObserver.encode(value);tileProduces++;}}};
      const result=delegate([...values.slice(0,4),next]);prepared.seal();framesProduced++;
      if(probe){const f=prepared.fieldForInspection;
        encoder.copyTextureToBuffer({texture:f.texture},{buffer:pendingProbe.buffers[0],bytesPerRow:pendingProbe.row},[f.width,f.height]);
        encoder.copyBufferToBuffer(f.flags,0,pendingProbe.buffers[1],0,f.width*f.height*4);}
      return result;
    }});
  }catch(error){if(activeEncoder)field.abortFrame(activeEncoder);await field.dispose();throw error;}
  async function readProbe(capture){try{
    await Promise.all(capture.buffers.map(b=>b.mapAsync(1)));if(closed||signal?.aborted)return;
    const rgba=new Float32Array(capture.buffers[0].getMappedRange()),flags=new Uint32Array(capture.buffers[1].getMappedRange());
    let requested=0,produced=0,invalidFlags=0,nonfinite=0,invalidLayers=0;
    for(let i=0;i<flags.length;i++){
      const flag=flags[i],a=rgba[i*4+3];if(flag&1)requested++;if(flag&2)produced++;
      if((flag&~3)!==0||flag===2)invalidFlags++;
      if(![rgba[i*4],rgba[i*4+1],rgba[i*4+2],a].every(Number.isFinite))nonfinite++;
      else if(flag===3?!(a>=0&&a<=1):a!==-1)invalidLayers++;
    }
    onStatus({fieldProbe:true,pass:produced>0&&requested===produced&&invalidFlags===0&&nonfinite===0&&invalidLayers===0,
      requested,produced,totalCells:flags.length,invalidFlags,nonfinite,invalidLayers,timingExcluded:true});
  }finally{for(const b of capture.buffers){b.unmap();b.destroy();}}}
  return Object.freeze({
    setMode(mode){framesProduced=0;tileProduces=0;probes=0;return runner.setMode(mode);},
    requestCompare:kind=>runner.requestCompare(kind),
    requestProbe(){if(probeRequested||pendingProbe||!runner.setMode('candidate'))throw Error('Probe unavailable/busy');probeRequested=true;},
    getStatus:()=>({...runner.getStatus(),framesProduced,tileProduces,probes,preparationTimings:runtime.timings}),
    afterSubmit(){const encoder=activeEncoder,capture=pendingProbe;activeEncoder=null;pendingProbe=null;
      const tasks=[runner.afterSubmit()];if(encoder)tasks.push(field.afterSubmit(encoder));if(capture)tasks.push(readProbe(capture));
      const task=Promise.allSettled(tasks).then(results=>{const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;});
      flights.add(task);task.then(()=>flights.delete(task),()=>flights.delete(task));return task;},
    // Host must first discard its unsubmitted encoder.
    dispose(){if(disposal)return disposal;closed=true;probeRequested=false;
      if(activeEncoder){field.abortFrame(activeEncoder);activeEncoder=null;}
      disposal=Promise.resolve().then(async()=>{try{await runner.dispose();}finally{
        await Promise.allSettled([...flights]);try{for(const b of pendingProbe?.buffers??[])b.destroy();pendingProbe=null;}
        finally{await field.dispose();}}});return disposal;},
  });
}
