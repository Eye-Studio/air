import {createWaterWaveClearanceSource} from './water-wave-continuation.mjs';
import {retainReachableWgslFunctions} from '../../engine/render/wgsl-reachable-functions.mjs';
import {extractUniqueFunction} from '../../engine/water/wgsl-function-source.mjs';

export function createCompactWaterChildSource(options={}){
  return retainReachableWgslFunctions(createWaterWaveClearanceSource(options),['waterWaveClearanceMain']).source;
}

export function createWaterChildReferenceSource(options={}){
  const source=createWaterWaveClearanceSource(options),entry='fn waterWaveClearanceMain(';
  if(source.split(entry).length!==2)throw Error('child reference entry seam');
  return source.replace(entry,'fn waterWaveClearanceReferenceMain(');
}

export function createSplitWaterChildSources(options={}){
  const source=createWaterWaveClearanceSource(options),main=extractUniqueFunction(source,'waterWaveClearanceMain');
  const launch=extractUniqueFunction(source,'waterTriangleIntervalLaunch'),stack='  var stack:array<u32,32>;';
  if(launch.split(stack).length!==2)throw Error('child launch proof seam');
  const proof=launch.slice(0,launch.indexOf(stack)).replace('fn waterTriangleIntervalLaunch(','fn waterChildLaunchProof(')+'  return 1u;\n}';
  const rgb='  var rgb=bitcast<vec4f>(endpoints[at+9u]).xyz;';
  if(main.split(rgb).length!==2)throw Error('child query/color seam');
  const query=main.slice(0,main.indexOf(rgb)).replace('fn waterWaveClearanceMain(','fn waterWaveClearanceQueryMain(')
    +'  children[j].clearance=vec4u(launchExpected.ids.xy,j+1u,1u);\n}';
  const call='  let clear=waterTriangleIntervalLaunch(tri,q.baryBox,q.directionRange.xyz,q.spec.y==1u,distance,256u,2048u);';
  if(main.split(call).length!==2)throw Error('child apply query seam');
  const apply=main.replace('fn waterWaveClearanceMain(','fn waterWaveClearanceApplyMain(').replace(call,
    '  if(waterChildLaunchProof(tri,q.baryBox,q.directionRange.xyz,q.spec.y==1u,distance,256u,2048u)!=1u){return;}\n'
    +'  if(any(q.clearance.xyz!=vec3u(launchExpected.ids.xy,j+1u))||q.clearance.w>2u){return;}\n  let clear=q.clearance.w;');
  return Object.freeze({
    query:retainReachableWgslFunctions(source.replace(main,query),['waterWaveClearanceQueryMain']).source,
    apply:retainReachableWgslFunctions(source.replace(main,apply)+'\n'+proof,['waterWaveClearanceApplyMain']).source,
  });
}
