import {createWaterWaveClearanceSource} from './water-wave-continuation.mjs';
import {instrumentIntervalLaunchWork} from '../../engine/water/interval-launch-work.mjs';
import {extractUniqueFunction} from '../../engine/water/wgsl-function-source.mjs';
import {retainReachableWgslFunctions} from '../../engine/render/wgsl-reachable-functions.mjs';

/** Diagnostic COPY only. Its output is never consumed by material resolution. */
export function createWaterChildWorkSource(options={}){
  const source=instrumentIntervalLaunchWork(createWaterWaveClearanceSource(options));
  const original=extractUniqueFunction(source,'waterWaveClearanceMain');
  const seam='  let clear=waterTriangleIntervalLaunch(';
  if(original.split(seam).length!==2)throw Error('child work query seam');
  let main=original.slice(0,original.indexOf(seam));
  main=main.replace('fn waterWaveClearanceMain(','fn waterWaveClearanceWorkMain(');
  const reset='  children[j].clearance=vec4u(launchExpected.ids.xy,j+1u,0u);';
  if(main.split(reset).length!==2)throw Error('child work initialization seam');
  main=main.replace(reset,reset+'\n  children[j].spec.w=0u;children[j].weights=vec4f(0.0);children[j].radiance=vec4f(0.0);');
  main+=`  let work=waterTriangleIntervalLaunchWork(tri,q.baryBox,q.directionRange.xyz,q.spec.y==1u,distance,256u,2048u);
  children[j].spec.w=0x80000000u|work.state;
  children[j].weights=vec4f(f32(work.visits),f32(work.tested),f32(work.nodeBoxes),f32(work.preciseCalls));
  children[j].radiance=vec4f(0.0,0.0,0.0,f32(work.started));
  children[j].clearance=vec4u(launchExpected.ids.xy,j+1u,work.state);
}`;
  return retainReachableWgslFunctions(source.replace(original,main),['waterWaveClearanceWorkMain']).source;
}
