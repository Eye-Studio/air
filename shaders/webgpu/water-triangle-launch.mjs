import {createTriangleVisibilityCommonSource} from './water-triangle-visibility.mjs';
import {createWaterRasterWitnessSource} from './water-raster-witness.mjs';
import {triangleLaunchIntervalSource} from '../../engine/water/triangle-launch-interval.mjs';

/** Finite accepted-mesh segment from a logical affine raster point, not a world
 * coverage/sky certificate. Group0 generated bindings and this query's buffers
 * MUST alias the same immutable producer lease. No arbitrary caller skip ID.
 */
export function createWaterTriangleLaunchSource({group=3,binding=0,foldedSurface=false}={}){
  if(typeof foldedSurface!=='boolean')throw TypeError('triangle launch surface mode');
  return createTriangleVisibilityCommonSource({group,binding,foldedSurface})
    +createWaterRasterWitnessSource({includeTrianglePrimitive:false,foldedSurface})
    +triangleLaunchIntervalSource+/* wgsl */`
fn waterTriangleLaunch(triangle:u32,bary:vec3f,position:vec3f,direction:vec3f,outward:bool,
  tMax:f32,maxVisits:u32,maxTriangles:u32)->u32 {
  if(!all(abs(direction)<=vec3f(1.0))||abs(dot(direction,direction)-1.0)>1e-4
    ||!(tMax>0.0)||tMax>1e6||maxVisits==0u||maxVisits>4096u
    ||maxTriangles==0u||maxTriangles>65536u||!triangleVisibilityInfoValid()
    ||triangleInfo.vertexCount!=generatedMesh.vertexCount
    ||triangleInfo.triangleCount!=arrayLength(&generatedIndices)/3u){return 0u;}
  let witness=waterRasterWitness(triangle,bary,position);if(witness.valid!=1u){return 0u;}
  var launch:array<vec3f,3>;
  for(var corner=0u;corner<3u;corner++){
    let at=triangle*3u+corner;let id=generatedIndices[at];
    if(triangleIndices[at]!=id){return 0u;}
    let vertex=triangleVertices[id];
    if(any(vertex.position!=generatedVertices[id].position)||any(vertex.normalJac!=generatedVertices[id].normalJac)){return 0u;}
    launch[corner]=vertex.position.xyz;
  }
  let u=occupiedIntervalExact(witness.uv.x);let v=occupiedIntervalExact(witness.uv.y);
  let sum=occupiedIntervalAdd(u,v);
  if(!occupiedIntervalAdmitted(sum)||!(u.lo>0.0)||!(v.lo>0.0)||!(sum.hi<1.0)){return 0u;}
  let a=triangleIVExact(launch[0]);let e1=triangleIVSub(triangleIVExact(launch[1]),a);
  let e2=triangleIVSub(triangleIVExact(launch[2]),a);
  let determinant=triangleIVDot(e1,triangleIVCross(triangleIVExact(direction),e2));
  if(!occupiedIntervalAdmitted(determinant)||!select(determinant.lo>0.0,determinant.hi<0.0,outward)){return 0u;}
  let origin=triangleIAffine(launch[0],launch[1],launch[2],witness.uv);
  if(!triangleIVValid(origin)){return 0u;}
  // The logical affine start lies ON this face and strictly inside it. A
  // certified nonparallel direction cannot meet that same plane again at t>0.
  // Other faces are tested against ALL starts in the outward-rounded enclosure.
  var stack:array<u32,32>;stack[0]=triangleInfo.nodeCount-1u;
  var pending=1u;var tested=0u;
  for(var visit=0u;visit<maxVisits;visit++){
    if(pending==0u){return 1u;}
    pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);
    if(shape.x==0u){return 0u;}if(shape.z>=triangleInfo.triangleCount){continue;}
    let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}
    if(shape.y==triangleInfo.leafCapacity){
      for(var candidate=node.first;candidate<node.first+node.kind;candidate++){
        if(tested>=maxTriangles){return 0u;}tested+=1u;
        if(candidate==triangle){continue;}
        let ids=vec3u(triangleIndices[candidate*3u],triangleIndices[candidate*3u+1u],triangleIndices[candidate*3u+2u]);
        if(any(ids>=vec3u(triangleInfo.vertexCount))){return 0u;}
        var points:array<vec3f,3>;
        for(var corner=0u;corner<3u;corner++){
          let vertex=triangleVertices[ids[corner]];
          if(vertex.position.w!=1.0||!triangleVisibilityFinite(vertex.position)||!triangleVisibilityFinite(vertex.normalJac)){return 0u;}
          points[corner]=vertex.position.xyz;
        }
        if(!waterCascadeTriangleValid(points[0],points[1],points[2])){return 0u;}
        let lo=min(points[0],min(points[1],points[2]));let hi=max(points[0],max(points[1],points[2]));
        if(!triangleIBox(origin,direction,lo,hi,tMax)){continue;}
        let hit=triangleIIntersect(origin,direction,points[0],points[1],points[2],tMax);
        if(hit!=1u){return hit;}
      }
    }else{
      if(pending+4u>32u||node.first>=at||at-node.first<4u){return 0u;}
      for(var child=0u;child<4u;child++){stack[pending+child]=node.first+child;}pending+=4u;
    }
  }
  return select(0u,1u,pending==0u);
}
`;
}
