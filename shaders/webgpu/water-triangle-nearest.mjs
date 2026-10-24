import {createTriangleVisibilityCommonSource} from './water-triangle-visibility.mjs';
import {createWaterRasterWitnessSource} from './water-raster-witness.mjs';
import {triangleLaunchIntervalSource} from '../../engine/water/triangle-launch-interval.mjs';
import {instrumentTriangleNearestWork} from '../../engine/water/triangle-traversal-diagnostics.mjs';

/** Bounded accepted-mesh query, in mesh-local distance units. All generated and
 * query buffers MUST alias the same immutable producer lease. HIT point/normal
 * are approximations, NOT child exact-launch or global-medium certificates.
 * State: 0 UNKNOWN, 1 CLEAR open segment, 2 uniquely ordered nearest crossing.
 * WaterTriangleNearest has an 80-byte WGSL storage stride (vec3 alignment).
 */
export function createWaterTriangleNearestSource({group=1,binding=0,foldedSurface=false,workDiagnostics=false}={}){
  if(typeof foldedSurface!=='boolean')throw TypeError('triangle nearest surface mode');
  if(typeof workDiagnostics!=='boolean')throw TypeError('triangle nearest work diagnostics');
  const source=createTriangleVisibilityCommonSource({group,binding,foldedSurface})
    +createWaterRasterWitnessSource({includeTrianglePrimitive:false,foldedSurface})
    +triangleLaunchIntervalSource+/* wgsl */`
struct WaterTriangleNearest {
  state:u32, triangle:u32, visits:u32, tested:u32,
  distance:vec2f, u:vec2f, v:vec2f,
  point:vec3f, pad:f32, normal:vec3f, pad2:f32,
}
// Same signed Moller-Trumbore enclosure/classification as triangleIIntersect;
// keep the outward-rounded quotients instead of discarding the crossing data.
fn waterTriangleNearestCandidate(origin:TriangleIntervalVector,direction:vec3f,
  a:vec3f,b:vec3f,c:vec3f,tMax:f32)->WaterTriangleNearest {
  var result:WaterTriangleNearest;
  let base=triangleIVExact(a);let e1=triangleIVSub(triangleIVExact(b),base);
  let e2=triangleIVSub(triangleIVExact(c),base);let d=triangleIVExact(direction);
  let p=triangleIVCross(d,e2);var determinant=triangleIVDot(e1,p);
  if(!occupiedIntervalAdmitted(determinant)||(determinant.lo<=0.0&&determinant.hi>=0.0)){return result;}
  let q0=triangleIVSub(origin,base);let q=triangleIVCross(q0,e1);
  var u=triangleIVDot(q0,p);var v=triangleIVDot(d,q);var distance=triangleIVDot(e2,q);
  if(determinant.hi<0.0){determinant=triangleINeg(determinant);u=triangleINeg(u);v=triangleINeg(v);distance=triangleINeg(distance);}
  let w=triangleISub(triangleISub(determinant,u),v);
  let far=triangleISub(distance,occupiedIntervalMultiply(occupiedIntervalExact(tMax),determinant));
  if(!occupiedIntervalAdmitted(u)||!occupiedIntervalAdmitted(v)||!occupiedIntervalAdmitted(w)
    ||!occupiedIntervalAdmitted(distance)||!occupiedIntervalAdmitted(far)){return result;}
  if(u.hi<0.0||v.hi<0.0||w.hi<0.0||distance.hi<=0.0||far.lo>=0.0){result.state=1u;return result;}
  if(!(u.lo>=0.0&&v.lo>=0.0&&w.lo>=0.0&&distance.lo>0.0&&far.hi<0.0)){return result;}
  let ti=occupiedIntervalDividePositive(distance,determinant);
  let ui=occupiedIntervalDividePositive(u,determinant);
  let vi=occupiedIntervalDividePositive(v,determinant);
  if(!occupiedIntervalAdmitted(ti)||!occupiedIntervalAdmitted(ui)||!occupiedIntervalAdmitted(vi)){return result;}
  // Quotient widening must not leak a hit beyond the open query segment.
  if(!(ti.lo>0.0&&ti.hi<tMax)){return result;}
  result.distance=vec2f(ti.lo,ti.hi);result.u=vec2f(ui.lo,ui.hi);result.v=vec2f(vi.lo,vi.hi);
  let uv=vec2f(ui.lo+(ui.hi-ui.lo)*0.5,vi.lo+(vi.hi-vi.lo)*0.5);
  result.point=a+(b-a)*uv.x+(c-a)*uv.y;
  let normal=cross(b-a,c-a);let scale=max(abs(normal.x),max(abs(normal.y),abs(normal.z)));
  if(!(scale>0.0)||!triangleVisibilityFinite(vec4f(normal,0.0))
    ||!triangleVisibilityFinite(vec4f(result.point,0.0))){return result;}
  result.normal=normalize(normal/scale);
  if(!triangleVisibilityFinite(vec4f(result.normal,0.0))){return result;}
  result.state=2u;return result;
}
fn waterTriangleNearest(triangle:u32,bary:vec3f,position:vec3f,direction:vec3f,outward:bool,
  tMax:f32,maxVisits:u32,maxTriangles:u32)->WaterTriangleNearest {
  var result:WaterTriangleNearest;
  if(!all(abs(direction)<=vec3f(1.0))||abs(dot(direction,direction)-1.0)>1e-4
    ||!(tMax>0.0)||tMax>1e6||maxVisits==0u||maxVisits>4096u
    ||maxTriangles==0u||maxTriangles>65536u||!triangleVisibilityInfoValid()
    ||triangleInfo.vertexCount!=generatedMesh.vertexCount
    ||triangleInfo.triangleCount!=arrayLength(&generatedIndices)/3u){return result;}
  let witness=waterRasterWitness(triangle,bary,position);if(witness.valid!=1u){return result;}
  var launch:array<vec3f,3>;
  for(var corner=0u;corner<3u;corner++){
    let at=triangle*3u+corner;let id=generatedIndices[at];
    if(triangleIndices[at]!=id){return result;}
    let vertex=triangleVertices[id];
    if(any(vertex.position!=generatedVertices[id].position)||any(vertex.normalJac!=generatedVertices[id].normalJac)){return result;}
    launch[corner]=vertex.position.xyz;
  }
  let u=occupiedIntervalExact(witness.uv.x);let v=occupiedIntervalExact(witness.uv.y);
  let sum=occupiedIntervalAdd(u,v);
  if(!occupiedIntervalAdmitted(sum)||!(u.lo>0.0)||!(v.lo>0.0)||!(sum.hi<1.0)){return result;}
  let a=triangleIVExact(launch[0]);let e1=triangleIVSub(triangleIVExact(launch[1]),a);
  let e2=triangleIVSub(triangleIVExact(launch[2]),a);
  let determinant=triangleIVDot(e1,triangleIVCross(triangleIVExact(direction),e2));
  if(!occupiedIntervalAdmitted(determinant)||!select(determinant.lo>0.0,determinant.hi<0.0,outward)){return result;}
  let origin=triangleIAffine(launch[0],launch[1],launch[2],witness.uv);
  if(!triangleIVValid(origin)){return result;}
  // Only this authenticated, strictly interior, nonparallel launch face can be
  // skipped: the logical affine ray cannot cross its plane again at t>0.
  var stack:array<u32,32>;stack[0]=triangleInfo.nodeCount-1u;
  var pending=1u;var found=false;var best:WaterTriangleNearest;
  for(var visit=0u;visit<maxVisits;visit++){
    if(pending==0u){break;}
    result.visits+=1u;
    pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);
    if(shape.x==0u){return result;}if(shape.z>=triangleInfo.triangleCount){continue;}
    let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}
    if(shape.y==triangleInfo.leafCapacity){
      for(var candidate=node.first;candidate<node.first+node.kind;candidate++){
        if(result.tested>=maxTriangles){return result;}result.tested+=1u;
        if(candidate==triangle){continue;}
        let ids=vec3u(triangleIndices[candidate*3u],triangleIndices[candidate*3u+1u],triangleIndices[candidate*3u+2u]);
        if(any(ids>=vec3u(triangleInfo.vertexCount))){return result;}
        var points:array<vec3f,3>;
        for(var corner=0u;corner<3u;corner++){
          let vertex=triangleVertices[ids[corner]];
          if(vertex.position.w!=1.0||!triangleVisibilityFinite(vertex.position)||!triangleVisibilityFinite(vertex.normalJac)){return result;}
          points[corner]=vertex.position.xyz;
        }
        if(!waterCascadeTriangleValid(points[0],points[1],points[2])){return result;}
        let lo=min(points[0],min(points[1],points[2]));let hi=max(points[0],max(points[1],points[2]));
        if(!triangleIBox(origin,direction,lo,hi,tMax)){continue;}
        var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);
        if(hit.state==0u){return result;}if(hit.state==1u){continue;}
        hit.triangle=candidate;
        if(found){
          if(hit.distance.y<best.distance.x){best=hit;}
          else if(!(best.distance.y<hit.distance.x)){return result;}
        }else{best=hit;found=true;}
      }
    }else{
      if(pending+4u>32u||node.first>=at||at-node.first<4u){return result;}
      for(var child=0u;child<4u;child++){stack[pending+child]=node.first+child;}pending+=4u;
    }
  }
  // Publish HIT/CLEAR only after the entire bounded traversal completes.
  if(pending!=0u){return result;}
  if(found){best.visits=result.visits;best.tested=result.tested;return best;}
  result.state=1u;return result;
}
`;
  return workDiagnostics?instrumentTriangleNearestWork(source):source;
}
