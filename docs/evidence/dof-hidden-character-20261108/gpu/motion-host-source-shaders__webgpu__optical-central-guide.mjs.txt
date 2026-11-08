import { createOpticalMotionPrimary } from './optical-primary-motion.mjs';

/** Stable, central-ray surface guide. Kept separate from sampled visibility;
 * never feed these zero-lens Gbuffers into physical sampled transport. */
export function createOpticalCentralGuide({ h, params } = {}) {
  let source = createOpticalMotionPrimary({ h, params });
  const range = h.builder.functionRange;
  if (/opticalGuide/.test(source)) throw Error('Optical guide namespace collision');
  const quantizer = range(source, 'apertureQuantizedStateLens').text;
  source = source.replace(quantizer, 'fn apertureQuantizedStateLens(lens:vec2f)->vec2f{return vec2f(0.0);}');
  const entry = range(source, 'apertureVisibilityMain').text;
  const publish = '  textureStore(opticalMotionOut, pixel, opticalMotionForHit(pixel, stateHit, origin, direction));';
  if (entry.split(publish).length !== 2) throw Error('Central guide primary boundary drift');
  source = source.replace(entry, entry.replace(publish, publish + '\n  textureStore(opticalGuideOut,pixel,opticalGuideForHit(stateHit,origin,direction));'));
  const helpers = `
@group(1) @binding(5) var opticalGuideOut:texture_storage_2d<rgba32float,write>;
${h.ray.createThinLensCocWGSL()}
fn opticalGuideForHit(hit:Hit,ro:vec3f,rd:vec3f)->vec4f {
  if(!(abs(hit.t)<=1e30)||!all(abs(ro)<=vec3f(1e30))||!all(abs(rd)<=vec3f(1e30))){return vec4f(-1.0);}
  let cosine=dot(rd,uCamForward());
  if(!(cosine>0.01)){return vec4f(-1.0);}
  let depth=select(1.0e6,hit.t,hit.t>0.0);
  let focal=uResolution().y/max(tan(radians(uFov())*0.5),0.001);
  let radius=thinLensCocRadius(depth,uFocusDist(),uAperture(),focal,cosine);
  let coc=select(radius,-radius,hit.t>0.0&&hit.t<uFocusDist());
  if(hit.t<=0.0){return vec4f(0.0,0.0,coc,0.0);}
  let current=ro+rd*hit.t;
  var previous=current; var previousValid=opticalMotionEnabled();
  // Keys identify surface classes and authoritative sphere slots. Static
  // non-sphere geometry is one class: depth/normal/transport gates still apply.
  var key=2.0;
  if(hit.isCharacter>0.5){
    key=1.0; previous=opticalPreviousCharacter.xyz;
    previousValid=previousValid&&opticalPreviousCharacter.w>0.5;
  } else if(hit.sphereId>=0.0){
    key=3.0+hit.sphereId;
    previousValid=previousValid&&(opticalMotionFrame.w&4u)!=0u&&hit.sphereId<f32(sphereCount());
    if(previousValid){previous+=spherePrevCenterOffset(hit.sphereId);}
  } else { previousValid=previousValid&&(opticalMotionFrame.w&2u)!=0u; }
  let forwardDepth=dot(current-uCamPos(),uCamForward());
  var priorDepth=0.0;
  if(previousValid){priorDepth=max(0.0,dot(previous-motionPrevCamPos(),motionPrevForward()));}
  if(!(forwardDepth>0.0)||!(forwardDepth<=1e30)||!(priorDepth<=1e30)){return vec4f(-1.0);}
  return vec4f(forwardDepth,priorDepth,coc,key);
}
`;
  return h.window.EngineWgslModuleSelector.selectStageModuleSource(helpers + source, 'apertureVisibilityMain');
}
