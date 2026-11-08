import { CHARACTER_PREVIOUS_GEOMETRY_ABI as abi } from '../../engine/character/previous-geometry.mjs';
import { createTiledAperturePrimary } from './aperture-primary-tile.mjs';

/** Optional sampled primary with a separate motion/validity plane. Material and
 * lens targets remain unchanged. No ordinary focus/history route is activated. */
export function createOpticalMotionPrimary({ h, params } = {}) {
  if (h?.characterVisibility?.fullBvh !== true) throw Error('Full-mesh primary visibility required');
  let source = createTiledAperturePrimary({ h, params });
  if (/opticalMotion|opticalPrevious|@group\s*\(\s*3\s*\)\s*@binding\s*\(\s*[12]\s*\)/.test(source)) throw Error('Optical motion namespace/binding collision');
  const range = h.builder.functionRange;
  const trace = range(source, 'traceCharacter').text;
  const anchor = '  let i = i32(triHit.w);';
  if (trace.split(anchor).length !== 2 || trace.split('  var hit = makeHit();').length !== 2) throw Error('Full character nearest provenance drift');
  source = source.replace(trace, trace.replace('  var hit = makeHit();', '  opticalPreviousCharacter = vec4f(0.0);\n  var hit = makeHit();')
    .replace(anchor, anchor + '\n  opticalPreviousCharacter = opticalPreviousPoint(u32(i), triHit.yz);'));
  const entry = range(source, 'apertureVisibilityMain').text;
  const store = '  textureStore(gbufHit3, pixel, vec4f(stateHit.uv, stateLens));';
  if (entry.split(store).length !== 2) throw Error('Stored-lens primary publication drift');
  source = source.replace(entry, entry.replace(store, store + '\n  textureStore(opticalMotionOut, pixel, opticalMotionForHit(pixel, stateHit, origin, direction));'));
  const helpers = `
@group(3) @binding(2) var<storage,read> opticalPreviousGeometry:array<u32>;
@group(1) @binding(4) var opticalMotionOut:texture_storage_2d<rgba16float,write>;
@group(3) @binding(1) var<uniform> opticalMotionFrame:vec4u;
var<private> opticalPreviousCharacter:vec4f;
fn opticalMotionEnabled() -> bool {
  return (opticalMotionFrame.w & 1u)!=0u && opticalMotionFrame.x>0u &&
    opticalMotionFrame.x-1u==opticalMotionFrame.y && motionCorrespondenceValid();
}
fn opticalPreviousPoint(triangle:u32,bary:vec2f) -> vec4f {
  if(!opticalMotionEnabled()){return vec4f(0.0);}
  let size=arrayLength(&opticalPreviousGeometry);
  if(size<${abi.headerWords}u){return vec4f(0.0);}
  if(opticalPreviousGeometry[0]!=${abi.magic}u || opticalPreviousGeometry[1]!=${abi.version}u ||
    opticalPreviousGeometry[7]!=opticalMotionFrame.y || opticalPreviousGeometry[8]!=opticalMotionFrame.z){return vec4f(0.0);}
  let vertices=opticalPreviousGeometry[2]; let triangles=opticalPreviousGeometry[3];
  if(vertices==0u||vertices>${abi.maxVertices}u||triangles==0u||triangles>${abi.maxTriangles}u||triangle>=triangles){return vec4f(0.0);}
  let positions=${abi.headerWords}u; let indices=positions+vertices*3u; let total=indices+triangles*3u;
  if(opticalPreviousGeometry[4]!=positions||opticalPreviousGeometry[5]!=indices||opticalPreviousGeometry[6]!=total||total>size){return vec4f(0.0);}
  let ids=vec3u(opticalPreviousGeometry[indices+triangle*3u],opticalPreviousGeometry[indices+triangle*3u+1u],opticalPreviousGeometry[indices+triangle*3u+2u]);
  if(any(ids>=vec3u(vertices))||!all(bary>=vec2f(0.0))||bary.x+bary.y>1.000001){return vec4f(0.0);}
  var p:array<vec3f,3>;
  for(var i=0u;i<3u;i++) {
    let at=positions+ids[i]*3u;
    p[i]=bitcast<vec3f>(vec3u(opticalPreviousGeometry[at],opticalPreviousGeometry[at+1u],opticalPreviousGeometry[at+2u]));
    if(!all(abs(p[i])<=vec3f(1e30))){return vec4f(0.0);}
  }
  let previous=p[0]*(1.0-bary.x-bary.y)+p[1]*bary.x+p[2]*bary.y;
  return vec4f(previous,1.0);
}
fn opticalMotionForHit(pixel:vec2i,hit:Hit,ro:vec3f,rd:vec3f)->vec4f {
  if(!opticalMotionEnabled()||!(abs(hit.t)<=1e30)||!all(abs(ro)<=vec3f(1e30))||!all(abs(rd)<=vec3f(1e30))){return vec4f(0.0,0.0,0.0,1.0);}
  var currentUv:vec2f; var previousUv:vec2f;
  if(hit.t>0.0) {
    let current=ro+rd*hit.t;
    if(!all(abs(current)<=vec3f(1e30))){return vec4f(0.0,0.0,0.0,1.0);}
    var previous=current;
    if(hit.isCharacter>0.5) {
      if(opticalPreviousCharacter.w<0.5){return vec4f(0.0,0.0,0.0,1.0);}
      previous=opticalPreviousCharacter.xyz;
    } else if(hit.sphereId>=0.0) {
      if((opticalMotionFrame.w & 4u)==0u||hit.sphereId>=f32(sphereCount())){return vec4f(0.0,0.0,0.0,1.0);}
      previous+=spherePrevCenterOffset(hit.sphereId);
    } else if((opticalMotionFrame.w & 2u)==0u){return vec4f(0.0,0.0,0.0,1.0);}
    if(!(dot(current-uCamPos(),uCamForward())>0.01)||!(dot(previous-motionPrevCamPos(),motionPrevForward())>0.01)){return vec4f(0.0,0.0,0.0,1.0);}
    currentUv=motionProjectToUv(current,uCamPos(),uCamForward(),uCamRight(),uCamUp(),uFov());
    previousUv=motionProjectToUv(previous,motionPrevCamPos(),motionPrevForward(),motionPrevRight(),motionPrevUp(),motionPrevFov());
  } else {
    if(!(dot(rd,uCamForward())>0.01)||!(dot(rd,motionPrevForward())>0.01)){return vec4f(0.0,0.0,0.0,1.0);}
    currentUv=motionProjectToUv(rd,vec3f(0.0),uCamForward(),uCamRight(),uCamUp(),uFov());
    previousUv=motionProjectToUv(rd,vec3f(0.0),motionPrevForward(),motionPrevRight(),motionPrevUp(),motionPrevFov());
  }
  if(!all(abs(currentUv)<vec2f(1e8))||!all(abs(previousUv)<vec2f(1e8))){return vec4f(0.0,0.0,0.0,1.0);}
  // Project BOTH surface points. Using the current pixel instead would turn
  // stochastic lens displacement into apparent object motion on a static scene.
  let velocity=(currentUv-previousUv)*uResolution();
  if(!all(abs(velocity)<=vec2f(65504.0))){return vec4f(0.0,0.0,0.0,1.0);}
  let historyUv=motionUvFromPixel(pixel)-velocity/uResolution();
  let outside=any(historyUv<vec2f(0.0))||any(historyUv>vec2f(1.0));
  return vec4f(velocity,1.0,select(0.0,1.0,outside));
}
`;
  return h.window.EngineWgslModuleSelector.selectStageModuleSource(h.ray.createRayMotionWGSL() + helpers + source, 'apertureVisibilityMain');
}
