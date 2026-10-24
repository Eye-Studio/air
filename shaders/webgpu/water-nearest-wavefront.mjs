import {nearestWavefrontRecords} from '../../engine/water/nearest-wavefront-contract.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../../engine/water/wgsl-function-source.mjs';
import {triangleLaunchIntervalSource} from '../../engine/water/triangle-launch-interval.mjs';
import {retainReachableWgslFunctions} from '../../engine/render/wgsl-reachable-functions.mjs';
import {createWaterTriangleNearestSource} from './water-triangle-nearest.mjs';
import {createTriangleVisibilityCommonSource} from './water-triangle-visibility.mjs';
import {createCascadeReflectionAdmissionQuerySource} from './water-cascade-reflection-admission.mjs';

const replace=(source,before,after)=>{
  if(source.split(before).length!==2)throw Error('wavefront authoritative source seam');
  return source.replace(before,after);
};
const reduced=(source,entry)=>retainReachableWgslFunctions(source,[entry]).source;
const hitRecord=extractUniqueStruct(createWaterTriangleNearestSource(),'WaterTriangleNearest');
const admissionRecord=extractUniqueStruct(createCascadeReflectionAdmissionQuerySource(),'CascadeReflectionAdmission');

/** Authentication remains the exact original prefix; only its publication differs. */
export function createWavefrontAuthSource({foldedSurface=false}={}){
  const original=createCascadeReflectionAdmissionQuerySource({foldedSurface,nearestSurface:true});
  const nearest=extractUniqueFunction(original,'waterTriangleNearest');
  const marker='  var stack:array<u32,32>;';
  if(nearest.split(marker).length!==2)throw Error('wavefront launch prefix seam');
  let launch=nearest.slice(0,nearest.indexOf(marker));
  launch=replace(launch,'fn waterTriangleNearest(','fn wavefrontLaunch(');
  launch=replace(launch,'->WaterTriangleNearest {','->WavefrontLaunch {');
  launch=replace(launch,'var result:WaterTriangleNearest;','var result:WavefrontLaunch;');
  launch+='  result.originLo=vec3f(origin.x.lo,origin.y.lo,origin.z.lo);\n  result.originHi=vec3f(origin.x.hi,origin.y.hi,origin.z.hi);\n  result.ready=1u;return result;\n}';
  let main=extractUniqueFunction(original,'cascadeReflectionAdmissionMain');
  const tail='  let nearest=waterTriangleNearest(';
  if(main.split(tail).length!==2)throw Error('wavefront parent call seam');
  main=main.slice(0,main.indexOf(tail))+/* wgsl */`
  let launch=wavefrontLaunch(q.spec.x,q.bary.xyz,point,q.direction.xyz,true,q.direction.w,q.spec.z,q.spec.w);
  if(launch.ready!=1u){return;}
  ctx.ids.w=1u;ctx.spec=q.spec;ctx.originLo=vec4f(launch.originLo,0.0);ctx.originHi=vec4f(launch.originHi,0.0);
  ctx.direction=q.direction;ctx.links=vec4u(0xffffffffu,0xffffffffu,0u,0u);
  if(wavefrontLimits.y!=arrayLength(&wavefrontQueries)||wavefrontLimits.x==0u
    ||q.spec.z>wavefrontLimits.z||q.spec.w>wavefrontLimits.w){ctx.ids.w=3u;}
  wavefrontQueries[i]=ctx;
}`;
  main=replace(main,'fn cascadeReflectionAdmissionMain(','fn wavefrontAuthMain(');
  main=replace(main,'if(i>=arrayLength(&admissions)){return;}','if(i>=arrayLength(&admissions)||i>=arrayLength(&wavefrontQueries)){return;}');
  main=replace(main,'  admissions[i].result=vec4u(launchExpected.ids.xy,i+1u,0u);','');
  main=replace(main,`  if(i>=arrayLength(&reflectionWaveHits)){return;}
  var initial:CascadeReflectionWaveHit;initial.ids=vec4u(launchExpected.ids.xy,i+1u,0u);
  reflectionWaveHits[i]=initial;`,`  var ctx:WavefrontQuery;ctx.ids=vec4u(launchExpected.ids.xy,i+1u,0u);wavefrontQueries[i]=ctx;`);
  let source=original.slice(0,original.lastIndexOf('@compute @workgroup_size(32)'));
  source=replace(source,'@group(2) @binding(3) var<storage,read_write> reflectionWaveHits:array<CascadeReflectionWaveHit>;',
    '@group(2) @binding(3) var<storage,read_write> wavefrontQueries:array<WavefrontQuery>;\n@group(2) @binding(4) var<uniform> wavefrontLimits:vec4u;');
  return reduced(source+nearestWavefrontRecords+'\nstruct WavefrontLaunch { originLo:vec3f, originHi:vec3f, ready:u32 }\n'+launch
    +'\n@compute @workgroup_size(32) '+main,'wavefrontAuthMain');
}

export const wavefrontInitSource=hitRecord+nearestWavefrontRecords+/* wgsl */`
@group(0) @binding(0) var<storage,read_write> workQueue:WavefrontQueue;
@group(0) @binding(1) var<uniform> expected:vec4u;
@group(0) @binding(2) var<uniform> limits:vec4u;
@compute @workgroup_size(1) fn wavefrontInitMain(){
  atomicStore(&workQueue.count,0u);atomicStore(&workQueue.fallbacks,0u);
  workQueue.capacity=select(0u,limits.x,limits.x==arrayLength(&workQueue.records));
  workQueue.owner=expected.x;workQueue.serial=expected.y;workQueue.pad0=0u;workQueue.pad1=0u;workQueue.pad2=0u;
}
`;

/** Box-only phase. Budget stops publish an exact prefix; other failures retry. */
export function createWavefrontCollectSource({foldedSurface=false}={}){
  const common=createTriangleVisibilityCommonSource({group:0,binding:0,foldedSurface});
  return reduced(common+triangleLaunchIntervalSource+hitRecord+nearestWavefrontRecords+/* wgsl */`
@group(0) @binding(4) var<storage,read_write> queries:array<WavefrontQuery>;
@group(0) @binding(5) var<storage,read_write> workQueue:WavefrontQueue;
@group(0) @binding(6) var<uniform> expected:vec4u;
@group(0) @binding(7) var<uniform> limits:vec4u;
@compute @workgroup_size(32) fn wavefrontCollectMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&queries)){return;}var q=queries[i];if(q.ids.w!=1u){return;}
  q.ids.w=3u;queries[i]=q;
  if(any(q.ids.xyz!=vec3u(expected.xy,i+1u))||q.spec.y!=1u||q.spec.z==0u||q.spec.z>limits.z||q.spec.w==0u||q.spec.w>limits.w
    ||limits.z!=256u||limits.w!=2048u||limits.y!=arrayLength(&queries)||limits.y>0xffffffffu/2048u
    ||workQueue.owner!=expected.x||workQueue.serial!=expected.y||workQueue.capacity!=limits.x
    ||limits.x!=arrayLength(&workQueue.records)||!triangleVisibilityInfoValid()
    ||q.originLo.w!=0.0||q.originHi.w!=0.0||any(q.counts!=vec4u(0u))
    ||any(q.links!=vec4u(0xffffffffu,0xffffffffu,0u,0u))){return;}
  let origin=TriangleIntervalVector(OccupiedClipInterval(q.originLo.x,q.originHi.x,1u),
    OccupiedClipInterval(q.originLo.y,q.originHi.y,1u),OccupiedClipInterval(q.originLo.z,q.originHi.z,1u));
  if(!triangleIVValid(origin)||!all(abs(q.direction.xyz)<=vec3f(1.0))||abs(dot(q.direction.xyz,q.direction.xyz)-1.0)>1e-4
    ||!(q.direction.w>0.0)||q.direction.w>1e6){return;}
  var stack:array<u32,32>;stack[0]=triangleInfo.nodeCount-1u;var pending=1u;
  for(var visit=0u;visit<q.spec.z;visit++){
    if(pending==0u){break;}q.counts.x+=1u;pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);
    if(shape.x==0u){return;}if(shape.z>=triangleInfo.triangleCount){continue;}
    let node=triangleNodes[at];if(!triangleIBox(origin,q.direction.xyz,node.lo,node.hi,q.direction.w)){continue;}
    if(shape.y==triangleInfo.leafCapacity){
      for(var candidate=node.first;candidate<node.first+node.kind;candidate++){
        if(q.counts.y>=q.spec.w){q.ids.w=4u;q.counts.z=2u;queries[i]=q;return;}
        q.counts.y+=1u;if(candidate==q.spec.x){continue;}
        let ids=vec3u(triangleIndices[candidate*3u],triangleIndices[candidate*3u+1u],triangleIndices[candidate*3u+2u]);
        if(any(ids>=vec3u(triangleInfo.vertexCount))){return;}var points:array<vec3f,3>;
        for(var corner=0u;corner<3u;corner++){
          let vertex=triangleVertices[ids[corner]];
          if(vertex.position.w!=1.0||!triangleVisibilityFinite(vertex.position)||!triangleVisibilityFinite(vertex.normalJac)){return;}
          points[corner]=vertex.position.xyz;
        }
        if(!waterCascadeTriangleValid(points[0],points[1],points[2])){return;}
        let lo=min(points[0],min(points[1],points[2]));let hi=max(points[0],max(points[1],points[2]));
        if(!triangleIBox(origin,q.direction.xyz,lo,hi,q.direction.w)){continue;}
        let slot=atomicAdd(&workQueue.count,1u);if(slot>=workQueue.capacity){return;}
        workQueue.records[slot]=WavefrontLink(i,candidate,0xffffffffu,expected.y,q.counts.x,q.counts.y);
        if(q.links.z==0u){q.links.x=slot;}else{workQueue.records[q.links.y].next=slot;}
        q.links.y=slot;q.links.z+=1u;
      }
    }else{
      if(pending+4u>32u||node.first>=at||at-node.first<4u){return;}
      for(var child=0u;child<4u;child++){stack[pending+child]=node.first+child;}pending+=4u;
    }
  }
  if(pending!=0u){q.ids.w=4u;q.counts.z=1u;queries[i]=q;return;}
  q.ids.w=2u;queries[i]=q;
}
`,'wavefrontCollectMain');
}

export function createWavefrontFallbackSource({foldedSurface=false}={}){
  const source=createCascadeReflectionAdmissionQuerySource({foldedSurface,nearestSurface:true});
  return replace(source,'  let q=admissions[i];','  if(admissions[i].result.w!=0x80000000u){return;}\n  let q=admissions[i];');
}
