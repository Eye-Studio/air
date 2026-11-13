import {createAtmosphereSolarEstimatorWGSL} from '../../shaders/webgpu/atmosphere-solar-estimator.mjs';

/** Intentionally incorrect lighting for cost attribution. Never register in RHI. */
export function buildAtmosphereSolarAblation(source,selector,{mode}={}){
  if(!['visibility-bypass','unit-solar-transmission'].includes(mode))
    throw TypeError('Explicit diagnostic ablation mode required');
  // Reuse full canonical-core authentication, but do not retain its estimator.
  createAtmosphereSolarEstimatorWGSL(source,selector);
  const part=selector.functionRange(source,'opticalDepthToSun');
  const visibility=`  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
`;
  let text;
  if(mode==='visibility-bypass'){
    if(part.text.split(visibility).length!==2)throw Error('Solar visibility ablation anchor drift');
    text=part.text.replace(visibility,'');
  }else{
    text=part.text.slice(0,part.text.indexOf('{')+1)+'\n  return 0.0;\n}';
  }
  const code=source.slice(0,part.start)+text+source.slice(part.end);
  selector.selectStageModuleSource(code,'atmosphereMain');
  return Object.freeze({code,mode,diagnosticOnly:true,qualityPreserving:false,
    scope:'Changes physical lighting. Timing differences are workload ablation, not a valid optimization or isolated additive operation cost.'});
}
