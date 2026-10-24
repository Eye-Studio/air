import {createWaterTriangleNearestSource} from './water-triangle-nearest.mjs';
import {createWaterTriangleLaunchSource} from './water-triangle-launch.mjs';
import {extractUniqueFunction} from '../../engine/water/wgsl-function-source.mjs';

/** Finite accepted-mesh clearance only: 0 UNKNOWN, 1 CLEAR, 2 BLOCKED.
 * Includes nearest and its common declarations exactly once; do not concatenate
 * another nearest/launch source. Uses mesh-local distance units and no new ABI.
 * Caller MUST supply the held state=2 nearest hit's triangle and (u.lo,u.hi,
 * v.lo,v.hi), under the SAME immutable generated/tree alias lease. This function
 * cannot authenticate caller provenance or certify full medium/world coverage.
 */
export function createWaterTriangleIntervalLaunchSource({group=1,binding=0,foldedSurface=false}={}){
  if(typeof foldedSurface!=='boolean')throw TypeError('triangle interval launch surface mode');
  const options={group,binding,foldedSurface};
  const canonical=extractUniqueFunction(createWaterTriangleLaunchSource(options),'waterTriangleLaunch');
  const marker='  var stack:array<u32,32>;';
  const start=canonical.indexOf(marker);
  if(start<0||canonical.indexOf(marker,start+1)>=0)throw Error('canonical triangle launch traversal mismatch');
  // Extract rather than fork the fail-closed tree traversal and parent-face skip.
  const traversal=canonical.slice(start);
  return createWaterTriangleNearestSource(options)+/* wgsl */`
fn waterTriangleIntervalLaunch(triangle:u32,uvBox:vec4f,direction:vec3f,outward:bool,
  tMax:f32,maxVisits:u32,maxTriangles:u32)->u32 {
  if(!triangleVisibilityFinite(uvBox)||!all(abs(direction)<=vec3f(1.0))
    ||abs(dot(direction,direction)-1.0)>1e-4
    ||!(tMax>0.0)||tMax>1e6||maxVisits==0u||maxVisits>4096u
    ||maxTriangles==0u||maxTriangles>65536u||!triangleVisibilityInfoValid()
    ||triangleInfo.vertexCount!=generatedMesh.vertexCount
    ||generatedMesh.vertexCount>arrayLength(&generatedVertices)
    ||generatedMesh.vertexCount>arrayLength(&basePositions)
    ||arrayLength(&generatedIndices)%3u!=0u
    ||triangleInfo.triangleCount!=arrayLength(&generatedIndices)/3u
    ||triangle>=triangleInfo.triangleCount){return 0u;}
  let u=OccupiedClipInterval(uvBox.x,uvBox.y,1u);
  let v=OccupiedClipInterval(uvBox.z,uvBox.w,1u);
  let sum=occupiedIntervalAdd(u,v);
  if(!occupiedIntervalAdmitted(u)||!occupiedIntervalAdmitted(v)
    ||!occupiedIntervalAdmitted(sum)||!(u.lo>0.0)||!(v.lo>0.0)||!(sum.hi<1.0)){return 0u;}
  var launch:array<vec3f,3>;
  for(var corner=0u;corner<3u;corner++){
    let at=triangle*3u+corner;let id=generatedIndices[at];
    if(id>=triangleInfo.vertexCount||triangleIndices[at]!=id){return 0u;}
    let vertex=triangleVertices[id];
    if(vertex.position.w!=1.0||!triangleVisibilityFinite(vertex.position)
      ||!triangleVisibilityFinite(vertex.normalJac)||!all(abs(vertex.position.xyz)<=vec3f(1e6))
      ||any(vertex.position!=generatedVertices[id].position)
      ||any(vertex.normalJac!=generatedVertices[id].normalJac)){return 0u;}
    launch[corner]=vertex.position.xyz;
  }
  if(!waterCascadeTriangleValid(launch[0],launch[1],launch[2])){return 0u;}
  let a=triangleIVExact(launch[0]);let e1=triangleIVSub(triangleIVExact(launch[1]),a);
  let e2=triangleIVSub(triangleIVExact(launch[2]),a);
  let determinant=triangleIVDot(e1,triangleIVCross(triangleIVExact(direction),e2));
  if(!occupiedIntervalAdmitted(determinant)||!select(determinant.lo>0.0,determinant.hi<0.0,outward)){return 0u;}
  let origin=triangleIVAdd(triangleIVAdd(a,triangleIVScale(e1,u)),triangleIVScale(e2,v));
  if(!triangleIVValid(origin)){return 0u;}
  // Every logical start is strictly inside the held parent face. Only that face
  // is skipped; all other faces see the entire outward-rounded origin enclosure.
`+traversal+'\n';
}
