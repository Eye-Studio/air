import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';

function replaceOnce(source,before,after){
  if(source.split(before).length!==2)throw Error('prepared triangle box source seam');
  return source.replace(before,after);
}

/** Diagnostic candidate only; not imported by the engine. */
export function createTrianglePreparedBoxSource(source){
  let offsets=extractUniqueFunction(source,'triangleSlabOffsets');
  offsets=replaceOnce(offsets,'fn triangleSlabOffsets(','fn triangleSlabOffsetsPrepared(');
  offsets=replaceOnce(offsets,'occupiedIntervalAdmitted(o)&&','');
  let box=extractUniqueFunction(source,'triangleIBox');
  box=replaceOnce(box,'fn triangleIBox(origin:TriangleIntervalVector,direction:vec3f,','fn triangleIBoxPrepared(ray:TriangleBoxRay,');
  box=replaceOnce(box,'  var starts=array<OccupiedClipInterval,3>(origin.x,origin.y,origin.z);\n','');
  box=replaceOnce(box,'    let o=starts[axis];let d=direction[axis];\n    if(!occupiedIntervalAdmitted(o)){return true;}',
    '    let flags=ray.flags[axis];\n    if((flags&1u)==0u){return true;}\n    let o=OccupiedClipInterval(ray.originLo[axis],ray.originHi[axis],1u);');
  box=replaceOnce(box,'if(d==0.0)','if((flags&4u)!=0u)');
  box=replaceOnce(box,'triangleSlabOffsets(lo[axis],hi[axis],o)','triangleSlabOffsetsPrepared(lo[axis],hi[axis],o)');
  box=replaceOnce(box,'if(d<0.0)','if((flags&2u)!=0u)');
  box=replaceOnce(box,'abs(d)','ray.absoluteDirection[axis]');
  return /* wgsl */`
struct TriangleBoxRay { originLo:vec3f, originHi:vec3f, absoluteDirection:vec3f, flags:vec3u }
fn trianglePrepareBoxRay(origin:TriangleIntervalVector,direction:vec3f)->TriangleBoxRay{
  var flags=vec3u(0u);var starts=array<OccupiedClipInterval,3>(origin.x,origin.y,origin.z);
  for(var axis=0u;axis<3u;axis++){
    flags[axis]=select(0u,1u,occupiedIntervalAdmitted(starts[axis]))
      |select(0u,2u,direction[axis]<0.0)|select(0u,4u,direction[axis]==0.0);
  }
  return TriangleBoxRay(vec3f(origin.x.lo,origin.y.lo,origin.z.lo),vec3f(origin.x.hi,origin.y.hi,origin.z.hi),abs(direction),flags);
}
`+offsets+'\n'+box;
}

export function prepareTriangleQuerySource(source){
  const stack='  var stack:array<u32,32>;stack[0]=triangleInfo.nodeCount-1u;';
  source=replaceOnce(source,stack,stack+'\n  let boxRay=trianglePrepareBoxRay(origin,direction);');
  source=replaceOnce(source,'triangleIBox(origin,direction,node.lo,node.hi,tMax)','triangleIBoxPrepared(boxRay,node.lo,node.hi,tMax)');
  return replaceOnce(source,'triangleIBox(origin,direction,lo,hi,tMax)','triangleIBoxPrepared(boxRay,lo,hi,tMax)');
}
