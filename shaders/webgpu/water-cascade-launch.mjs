import {waterGeneratedSurfaceMeshSource} from './water-surface-vertex.mjs';
import {createWaterTriangleLaunchSource} from './water-triangle-launch.mjs';

const supportRecord=/* wgsl */`
struct CascadeSupport { ids:vec4u, interior:vec4f, state:vec4u }
struct CascadeLaunchExpected { ids:vec4u }
`;

// A segment strictly inside the rectangle cannot intersect any extruded boundary
// edge: each entire linear edge lies on its authored side of that rectangle.
export const cascadeSupportBuildSource=waterGeneratedSurfaceMeshSource+supportRecord+/* wgsl */`
@group(0) @binding(3) var<storage,read> supportEdges:array<vec4u>;
@group(0) @binding(4) var<uniform> supportExpected:CascadeLaunchExpected;
@group(0) @binding(5) var<storage,read_write> supportOutput:CascadeSupport;
var<workgroup> supportBounds:array<vec4f,64>;
var<workgroup> supportBad:array<u32,64>;
var<workgroup> supportCounts:array<vec4u,64>;
@compute @workgroup_size(64) fn cascadeSupportMain(@builtin(local_invocation_index) lane:u32){
  var bounds=vec4f(-3.402823466e38,3.402823466e38,-3.402823466e38,3.402823466e38);
  var bad=u32(arrayLength(&supportEdges)!=512u||generatedMesh.vertexCount!=arrayLength(&generatedVertices)
    ||generatedMesh.vertexCount!=arrayLength(&basePositions)||any(supportExpected.ids.xy==vec2u(0u))
    ||!any(supportExpected.ids.zw!=vec2u(0u)));
  var counts=vec4u(0u);
  for(var i=lane;i<arrayLength(&supportEdges);i+=64u){
    let edge=supportEdges[i];
    if(edge.x>=generatedMesh.vertexCount||edge.y>=generatedMesh.vertexCount||edge.z>3u||edge.w!=0u){bad=1u;continue;}
    counts[edge.z]+=1u;
    for(var corner=0u;corner<2u;corner++){
      let id=select(edge.x,edge.y,corner==1u);let p=generatedVertices[id].position;
      let base=basePositions[id];
      let authored=select(base.x,base.y,edge.z>=2u);
      let expected=select(-256.0,256.0,(edge.z&1u)!=0u);
      if(p.w!=1.0||!generatedFinite4(p)||authored!=expected){bad=1u;continue;}
      if(edge.z==0u){bounds.x=max(bounds.x,p.x);}
      else if(edge.z==1u){bounds.y=min(bounds.y,p.x);}
      else if(edge.z==2u){bounds.z=max(bounds.z,p.z);}
      else{bounds.w=min(bounds.w,p.z);}
    }
  }
  supportBounds[lane]=bounds;supportBad[lane]=bad;supportCounts[lane]=counts;workgroupBarrier();
  if(lane!=0u){return;}
  for(var i=1u;i<64u;i++){
    let b=supportBounds[i];bounds=vec4f(max(bounds.x,b.x),min(bounds.y,b.y),max(bounds.z,b.z),min(bounds.w,b.w));
    bad|=supportBad[i];
    counts+=supportCounts[i];
  }
  let valid=bad==0u&&all(counts==vec4u(128u))&&generatedFinite4(bounds)&&bounds.x<bounds.y&&bounds.z<bounds.w;
  supportOutput=CascadeSupport(supportExpected.ids,bounds,vec4u(u32(valid),512u,generatedMesh.vertexCount,0u));
}
`;

export function createCascadeLaunchQuerySource({foldedSurface=false}={}){
  return waterGeneratedSurfaceMeshSource+/* wgsl */`
@group(0) @binding(4) var<storage,read> generatedIndices:array<u32>;
`+createWaterTriangleLaunchSource({group:1,foldedSurface})+supportRecord+/* wgsl */`
struct CascadeLaunchRequest { spec:vec4u, bary:vec4f, position:vec4f, direction:vec4f, stamp:vec4u }
struct CascadeLaunchResult { ids:vec4u, outcome:vec4u, pointRange:vec4f, directionSide:vec4f }
@group(2) @binding(0) var<storage,read> launchRequests:array<CascadeLaunchRequest>;
@group(2) @binding(1) var<storage,read_write> launchResults:array<CascadeLaunchResult>;
@group(2) @binding(2) var<uniform> launchSupport:CascadeSupport;
@group(2) @binding(3) var<uniform> launchExpected:CascadeLaunchExpected;
fn cascadeSupportContains(origin:TriangleIntervalVector,direction:vec3f,distance:f32)->bool {
  if(any(launchSupport.ids!=launchExpected.ids)||launchSupport.state.x!=1u
    ||launchSupport.state.y!=512u||launchSupport.state.z!=generatedMesh.vertexCount
    ||launchSupport.state.w!=0u||!generatedFinite4(launchSupport.interior)
    ||!triangleIVValid(origin)||!generatedFinite4(vec4f(direction,distance))||!(distance>0.0)){return false;}
  let end=triangleIVAdd(origin,triangleIVScale(triangleIVExact(direction),occupiedIntervalExact(distance)));
  if(!triangleIVValid(end)){return false;}
  let r=launchSupport.interior;
  return origin.x.lo>r.x&&origin.x.hi<r.y&&origin.z.lo>r.z&&origin.z.hi<r.w
    &&end.x.lo>r.x&&end.x.hi<r.y&&end.z.lo>r.z&&end.z.hi<r.w;
}
@compute @workgroup_size(32) fn cascadeLaunchMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&launchRequests)||i>=arrayLength(&launchResults)){return;}
  let q=launchRequests[i];
  launchResults[i]=CascadeLaunchResult(launchExpected.ids,vec4u(0u,q.spec.x,i+1u,q.stamp.y),vec4f(0.0),vec4f(0.0));
  if(q.stamp.x!=i+1u||q.stamp.z>1u||q.stamp.w!=0u||q.spec.y>1u
    ||(q.position.w!=0.0&&q.position.w!=1.0)||q.bary.w!=0.0){return;}
  if(q.spec.x>=arrayLength(&generatedIndices)/3u){return;}
  let at=q.spec.x*3u;
  let ids=vec3u(generatedIndices[at],generatedIndices[at+1u],generatedIndices[at+2u]);
  if(any(ids>=vec3u(generatedMesh.vertexCount))){return;}
  let a=generatedVertices[ids.x].position.xyz;let b=generatedVertices[ids.y].position.xyz;let c=generatedVertices[ids.z].position.xyz;
  let sum=q.bary.x+q.bary.y+q.bary.z;
  if(!(sum>0.0)){return;}
  let uv=q.bary.yz/sum;let point=a+(b-a)*uv.x+(c-a)*uv.y;
  let supplied=select(point,q.position.xyz,q.position.w==1.0);
  let witness=waterRasterWitness(q.spec.x,q.bary.xyz,supplied);
  if(witness.valid!=1u){return;}
  let direction=select(q.direction.xyz,witness.normal*select(-1.0,1.0,q.spec.y==1u),q.stamp.z==1u);
  let origin=triangleIAffine(a,b,c,witness.uv);
  if(!cascadeSupportContains(origin,direction,q.direction.w)){return;}
  let result=waterTriangleLaunch(q.spec.x,q.bary.xyz,supplied,direction,q.spec.y==1u,
    q.direction.w,q.spec.z,q.spec.w);
  launchResults[i]=CascadeLaunchResult(launchExpected.ids,vec4u(result,q.spec.x,i+1u,q.stamp.y),
    vec4f(witness.point,q.direction.w),vec4f(direction,f32(q.spec.y)));
}
`;
}
