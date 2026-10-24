import {waterReflectionQueueFrameSource} from './water-reflection-queue.mjs';
import {waterDielectricInterfaceSource} from './water-dielectric-interface.mjs';
import {waterRadianceInterfaceSource} from '../../engine/water/radiance-interface.mjs';
import {WORLD_RAY_GPU_REQUEST_WGSL} from '../../engine/render/world-ray-endpoint-source.mjs';
import {createWaterTriangleNearestSource} from './water-triangle-nearest.mjs';
import {createWaterTriangleIntervalLaunchSource} from './water-triangle-interval-launch.mjs';
import {waterGeneratedSurfaceMeshSource} from './water-surface-vertex.mjs';
import {createCascadeLaunchQuerySource} from './water-cascade-launch.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../../engine/water/wgsl-function-source.mjs';

export const WATER_WAVE_CHILD_BYTES=128;
export const WATER_WAVE_RADIANCE_BYTES=32;
const child=/* wgsl */`
struct WaterWaveChild {
  ids:vec4u, spec:vec4u, baryBox:vec4f, origin:vec4f,
  directionRange:vec4f, weights:vec4f, clearance:vec4u, radiance:vec4f,
}
struct WaterWaveRadiance { ids:vec4u, radiance:vec4f }
struct WaterWaveParameters { absorptionIor:vec4f, endpoint:vec4u }
fn waveFinite(v:vec4f)->bool {return all((bitcast<vec4u>(v)&vec4u(0x7f800000u))!=vec4u(0x7f800000u));}
`;
const nearest=extractUniqueStruct(createWaterTriangleNearestSource(),'WaterTriangleNearest');
export const waterWavePrepareSource=waterReflectionQueueFrameSource+nearest+child+WORLD_RAY_GPU_REQUEST_WGSL+waterDielectricInterfaceSource+/* wgsl */`
struct WaveParent { spec:vec4u,bary:vec4f,position:vec4f,direction:vec4f,stamp:vec4u,result:vec4u }
struct WaveHit { ids:vec4u,hit:WaterTriangleNearest }
@group(0) @binding(0) var<storage,read> parents:array<WaveParent>;
@group(0) @binding(1) var<storage,read> hits:array<WaveHit>;
@group(0) @binding(2) var<uniform> frame:WaterReflectionQueueFrame;
@group(0) @binding(3) var<storage,read_write> children:array<WaterWaveChild>;
@group(0) @binding(4) var<storage,read_write> requests:array<WorldEndpointGpuRequest>;
@group(0) @binding(5) var<uniform> parameters:WaterWaveParameters;
@compute @workgroup_size(64) fn waterWavePrepareMain(@builtin(global_invocation_id) gid:vec3u){
  let j=gid.x;if(j>=arrayLength(&children)||j>=arrayLength(&requests)){return;}
  let i=j/2u;let branch=j%2u;let identity=vec4u(frame.extentSerial.wz,j+1u,i+1u);
  var q:WaterWaveChild;q.ids=identity;q.clearance=vec4u(identity.xyz,0u);children[j]=q;
  requests[j]=WorldEndpointGpuRequest(vec4f(0.0),vec4f(0.0),vec4u(identity.xyz,0u));
  if(i>=arrayLength(&parents)||i>=arrayLength(&hits)){return;}
  let parent=parents[i];let h=hits[i];
  let expected=vec4u(frame.extentSerial.wz,i+1u,2u);
  if(any(parent.result!=expected)||any(h.ids!=expected)||h.hit.state!=2u||h.hit.triangle==parent.spec.x
    ||!waveFinite(vec4f(h.hit.distance,h.hit.u))||!waveFinite(vec4f(h.hit.v,0.0,0.0))
    ||!(h.hit.distance.x>0.0)||h.hit.distance.y<h.hit.distance.x||h.hit.distance.y>=parent.direction.w
    ||!waveFinite(vec4f(h.hit.point,0.0))||!waveFinite(vec4f(h.hit.normal,0.0))
    ||abs(dot(h.hit.normal,h.hit.normal)-1.0)>1e-4||!waveFinite(parameters.absorptionIor)
    ||any(parameters.absorptionIor.xyz<vec3f(0.0))||parameters.absorptionIor.w<=1.0){return;}
  var r=vec3f(0.0);var t=vec3f(0.0);var f=0.0;var exiting=false;
  let transmitted=waterSecondaryDielectric(parent.direction.xyz,h.hit.normal,parameters.absorptionIor.w,&r,&t,&f,&exiting);
  // This bounded continuation is launched by a parent AIR reflection only.
  if(exiting){return;}
  let coefficient=select(f,1.0-f,branch==1u);
  q.weights=vec4f(f,parameters.absorptionIor.w,0.0,coefficient);
  children[j]=q;if(coefficient==0.0||(branch==1u&&!transmitted)){return;}
  let direction=select(r,t,branch==1u);
  let remaining=frame.originToRender.w-h.hit.distance.y;
  if(!waveFinite(vec4f(direction,remaining))||abs(dot(direction,direction)-1.0)>1e-5||!(remaining>0.0)){return;}
  // Approximate world endpoint ray; the LOCAL clearance check retains the full
  // actual hit enclosure instead of treating this midpoint as an exact launch.
  let worldOrigin=(frame.normalToRender*vec4f(h.hit.point,0.0)).xyz+frame.originToRender.xyz;
  let worldDirection=(frame.normalToRender*vec4f(direction,0.0)).xyz;
  if(!waveFinite(vec4f(worldOrigin,0.0))||!waveFinite(vec4f(worldDirection,remaining))
    ||abs(dot(worldDirection,worldDirection)-1.0)>1e-5){return;}
  q.spec=vec4u(h.hit.triangle,u32(branch==0u),1u,0u);
  q.baryBox=vec4f(h.hit.u,h.hit.v);q.origin=vec4f(worldOrigin,0.0);
  q.directionRange=vec4f(direction,remaining);q.radiance=vec4f(worldDirection,remaining);
  children[j]=q;
  requests[j]=WorldEndpointGpuRequest(q.origin,q.radiance,vec4u(identity.xyz,1u));
}
`;

export function createWaterWaveClearanceSource({foldedSurface=false,skyContinuation=false}={}){
  if(typeof skyContinuation!=='boolean')throw TypeError('water wave sky continuation');
  const canonical=createCascadeLaunchQuerySource({foldedSurface});
  return waterGeneratedSurfaceMeshSource+`
@group(0) @binding(4) var<storage,read> generatedIndices:array<u32>;
`+createWaterTriangleIntervalLaunchSource({group:1,foldedSurface})+waterReflectionQueueFrameSource+child
    +extractUniqueStruct(canonical,'CascadeSupport')+extractUniqueStruct(canonical,'CascadeLaunchExpected')+`
@group(2) @binding(0) var<storage,read_write> children:array<WaterWaveChild>;
@group(2) @binding(1) var<uniform> launchSupport:CascadeSupport;
@group(2) @binding(2) var<uniform> launchExpected:CascadeLaunchExpected;
@group(2) @binding(3) var<storage,read> endpoints:array<vec4u>;
@group(2) @binding(4) var<uniform> parameters:WaterWaveParameters;
`+extractUniqueFunction(canonical,'cascadeSupportContains')+(skyContinuation?`
// Once the entire start enclosure is strictly ABOVE this accepted mesh's root
// bound and moves upward, no later point can meet any of its triangles.
fn waveSkyEscapeDistance(origin:TriangleIntervalVector,direction:vec3f,limit:f32)->f32 {
  if(!triangleVisibilityInfoValid()||!triangleIVValid(origin)||!(direction.y>0.0)){return -1.0;}
  let at=triangleInfo.nodeCount-1u;let shape=triangleVisibilityNodeShape(at);
  if(shape.x!=1u||shape.y!=1u||shape.z!=0u){return -1.0;}
  let ceiling=occupiedClipExpand(triangleNodes[at].hi.y,16u);
  if(!occupiedIntervalAdmitted(ceiling)){return -1.0;}
  let range=occupiedIntervalDividePositive(triangleISub(occupiedIntervalExact(ceiling.hi),origin.y),occupiedIntervalExact(direction.y));
  if(!occupiedIntervalAdmitted(range)||!(range.hi>0.0)||range.hi>limit){return -1.0;}
  let end=triangleIVAdd(origin,triangleIVScale(triangleIVExact(direction),occupiedIntervalExact(range.hi)));
  if(!triangleIVValid(end)||!(end.y.lo>triangleNodes[at].hi.y)){return -1.0;}
  return range.hi;
}
`:'')+`
@compute @workgroup_size(32) fn waterWaveClearanceMain(@builtin(global_invocation_id) gid:vec3u){
  let j=gid.x;if(j>=arrayLength(&children)){return;}let q=children[j];
  let expected=parameters.endpoint;
  children[j].clearance=vec4u(launchExpected.ids.xy,j+1u,0u);
  if(any(q.ids!=vec4u(launchExpected.ids.xy,j+1u,j/2u+1u))||q.spec.z!=1u||q.spec.w!=0u||q.spec.y>1u
    ||any(expected.xy==vec2u(0u))||expected.z!=arrayLength(&children)||expected.w!=0u
    ||arrayLength(&endpoints)!=expected.z*11u){return;}
  let at=j*11u;
  if(any(endpoints[at+10u]!=vec4u(j,expected.y,j+1u,expected.x))
    ||any(endpoints[at]!=bitcast<vec4u>(q.origin))||any(endpoints[at+1u]!=bitcast<vec4u>(q.radiance))){return;}
  let outcome=endpoints[at+8u].x;
  ${skyContinuation?'let sky=outcome==7u&&q.spec.y==1u;':'let sky=false;'}
  ${skyContinuation?'if(outcome!=1u&&!sky)':'if(outcome!=1u)'}{children[j].clearance=vec4u(launchExpected.ids.xy,j+1u,select(4u,3u,outcome==2u));return;}
  var distance=bitcast<f32>(endpoints[at+2u].x);
  if(!sky&&(!waveFinite(vec4f(distance))||!(distance>0.0)||distance>q.directionRange.w)){return;}
  let tri=q.spec.x;if(tri>=arrayLength(&generatedIndices)/3u){return;}
  let ids=vec3u(generatedIndices[tri*3u],generatedIndices[tri*3u+1u],generatedIndices[tri*3u+2u]);
  if(any(ids>=vec3u(generatedMesh.vertexCount))||any(ids>=vec3u(arrayLength(&generatedVertices)))){return;}
  let a=generatedVertices[ids.x].position.xyz;let b=generatedVertices[ids.y].position.xyz;let c=generatedVertices[ids.z].position.xyz;
  let u=OccupiedClipInterval(q.baryBox.x,q.baryBox.y,1u);let v=OccupiedClipInterval(q.baryBox.z,q.baryBox.w,1u);
  let origin=triangleIVAdd(triangleIVAdd(triangleIVExact(a),triangleIVScale(triangleIVSub(triangleIVExact(b),triangleIVExact(a)),u)),
    triangleIVScale(triangleIVSub(triangleIVExact(c),triangleIVExact(a)),v));
  ${skyContinuation?'if(sky){distance=waveSkyEscapeDistance(origin,q.directionRange.xyz,q.directionRange.w);if(!(distance>0.0)){return;}}':''}
  if(!cascadeSupportContains(origin,q.directionRange.xyz,distance)){return;}
  let clear=waterTriangleIntervalLaunch(tri,q.baryBox,q.directionRange.xyz,q.spec.y==1u,distance,256u,2048u);
  if(clear!=1u){children[j].clearance=vec4u(launchExpected.ids.xy,j+1u,select(0u,2u,clear==2u));return;}
  var rgb=bitcast<vec4f>(endpoints[at+9u]).xyz;
  if(!waveFinite(vec4f(rgb,0.0))||any(rgb<vec3f(0.0))){return;}
  if(q.spec.y==0u){rgb*=exp(-parameters.absorptionIor.xyz*distance);}
  if(!waveFinite(vec4f(rgb,distance))){return;}
  children[j].radiance=vec4f(rgb,distance);
  ${skyContinuation?'children[j].spec.w=select(1u,7u,sky);':''}
  children[j].clearance=vec4u(launchExpected.ids.xy,j+1u,1u);
}
`;
}

export const waterWaveResolveSource=child+waterRadianceInterfaceSource+`
@group(0) @binding(0) var<storage,read> children:array<WaterWaveChild>;
@group(0) @binding(1) var<storage,read_write> result:array<WaterWaveRadiance>;
@group(0) @binding(2) var<uniform> identity:vec4u;
@compute @workgroup_size(64) fn waterWaveResolveMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&result)){return;}
  result[i]=WaterWaveRadiance(vec4u(identity.xy,i+1u,0u),vec4f(0.0));
  if(arrayLength(&children)!=arrayLength(&result)*2u){return;}
  let r=children[i*2u];let t=children[i*2u+1u];
  if(any(r.ids!=vec4u(identity.xy,i*2u+1u,i+1u))||any(t.ids!=vec4u(identity.xy,i*2u+2u,i+1u))
    ||!waveFinite(r.weights)||!waveFinite(t.weights)||r.weights.x<0.0||r.weights.x>1.0
    ||r.weights.y<=1.0||r.weights.z!=0.0||any(r.weights.xyz!=t.weights.xyz)
    ||r.weights.w!=r.weights.x||t.weights.w!=1.0-r.weights.x){return;}
  var reflection=vec3f(0.0);var transmission=vec3f(0.0);
  if(r.weights.w>0.0){
    if(any(r.clearance!=vec4u(identity.xy,i*2u+1u,1u))||r.spec.z!=1u||r.spec.y!=1u){return;}
    reflection=r.radiance.xyz;
  }
  if(t.weights.w>0.0){
    if(any(t.clearance!=vec4u(identity.xy,i*2u+2u,1u))||t.spec.z!=1u||t.spec.y!=0u){return;}
    transmission=t.radiance.xyz;
  }
  if(!waveFinite(vec4f(reflection,0.0))||!waveFinite(vec4f(transmission,0.0))
    ||any(reflection<vec3f(0.0))||any(transmission<vec3f(0.0))){return;}
  let color=waterRadianceInterfaceMix(reflection,transmission,r.weights.x,r.weights.y,false);
  if(!waveFinite(vec4f(color,0.0))){return;}
  result[i]=WaterWaveRadiance(vec4u(identity.xy,i+1u,1u),vec4f(color,1.0));
}
`;
