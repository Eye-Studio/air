import {withAtmosphereSolarHistory} from '../shaders/webgpu/atmosphere-solar-history.mjs';
import {createSolarCycleHistory} from './solar-cycle-history.mjs';

/** OFF full-target finite-primary variant. Borrowed groups must match the
 * authenticated source bank. Caller owns frozen fingerprint and submit/discard.
 */
export async function createAtmosphereSolarHistoryPass(device,{source,selector,sceneLayout,atmosphereLayout,
  width,height,maxBytes}={}) {
  if(!sceneLayout||!atmosphereLayout)throw TypeError('Solar atmosphere borrowed layouts required');
  const code=selector.selectStageModuleSource(withAtmosphereSolarHistory(source,selector,{packed:true}),'atmosphereMain');
  const owner=createSolarCycleHistory(device,{width,height,maxBytes,packed:true});
  let pipeline;
  try {
    const module=device.createShaderModule({label:'atmosphere-solar-history',code});
    const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
    if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
    pipeline=await device.createComputePipelineAsync({label:'atmosphere-solar-history',
      layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,atmosphereLayout,owner.layout]}),
      compute:{module,entryPoint:'atmosphereMain'}});
  } catch(error) {
    try {await owner.dispose();} catch(retirementError) {
      const combined=new AggregateError([error,retirementError],'Solar atmosphere preparation and retirement failed');
      combined.retire=()=>owner.dispose();throw combined;
    }
    throw error;
  }
  return {
    width,height,bytes:owner.bytes,
    encode(encoder,{sceneBindGroup,atmosphereBindGroup,fingerprint,targetWidth,targetHeight,viewOffsetX=0}={}) {
      if(!sceneBindGroup||!atmosphereBindGroup)throw TypeError('Solar atmosphere borrowed groups required');
      if(targetWidth!==width||targetHeight!==height||viewOffsetX!==0)
        throw RangeError('Solar atmosphere requires matching full-target mono dimensions');
      return owner.encode(encoder,fingerprint,({bindGroup})=>{
        const pass=encoder.beginComputePass({label:'atmosphere-solar-history'});
        try {pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBindGroup);
          pass.setBindGroup(1,atmosphereBindGroup);pass.setBindGroup(2,bindGroup);
          pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));
        } finally {pass.end();}
      });
    },
    afterSubmit:(encoder,validation)=>owner.afterSubmit(encoder,validation),
    discard:encoder=>owner.discard(encoder),invalidate:()=>owner.invalidate(),dispose:()=>owner.dispose(),
  };
}
