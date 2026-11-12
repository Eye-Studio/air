import {validateLocalEmitterAbsenceUniforms} from '../shaders/webgpu/local-emitter-absence-source.mjs';

/** One effective packet for all views. Never modify the game's requested light. */
export function resolveLocalEmitterFrame(requested,scene,snapshot){
  if(!requested||typeof requested!=='object'||Array.isArray(requested))throw TypeError('Requested emitter frame required');
  if(!snapshot?.usable){
    const error=Error('Local emitter pipelines pending for the current bank');
    error.code='AIR_LOCAL_EMITTER_PENDING';throw error;
  }
  const effective=snapshot.effectivePolicy,pipeline=snapshot.pipelinePolicy;
  for(const key of ['headlamp','lineLights']){
    if(typeof effective?.[key]!=='boolean'||typeof pipeline?.[key]!=='boolean'
      ||effective[key]&&!pipeline[key])throw Error('Incompatible local emitter policy snapshot');
  }
  const frame={...requested},sourceCount=scene?.lineLightCount??requested.lineLightCount??0;
  validateLocalEmitterAbsenceUniforms({headlamp:true,lineLights:true},
    {playerLightIntensity:requested.playerLightIntensity??0,lineLightCount:sourceCount});
  frame.playerLightIntensity=effective.headlamp?(requested.playerLightIntensity??0):0;
  frame.playerLensIntensity=effective.headlamp?(requested.playerLensIntensity??0):0;
  frame.lineLightCount=effective.lineLights?sourceCount:0;
  validateLocalEmitterAbsenceUniforms(pipeline,{playerLightIntensity:frame.playerLightIntensity,lineLightCount:frame.lineLightCount});
  if(snapshot.requiresHistoryReset){frame.frameAlpha=1;frame.resetMotionBlur=true;}
  return {frame,scene:scene&&frame.lineLightCount!==sourceCount?{...scene,lineLightCount:frame.lineLightCount}:scene};
}
