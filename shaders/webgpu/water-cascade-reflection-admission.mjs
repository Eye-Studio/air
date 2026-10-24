import {worldRayQueueDeclarations} from '../../engine/render/world-ray-queue-contract.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../../engine/water/wgsl-function-source.mjs';
import {waterReflectionQueueFrameSource} from './water-reflection-queue.mjs';
import {waterReflectionEndpointResolveSource} from './water-reflection-endpoints.mjs';
import {waterGeneratedSurfaceMeshSource} from './water-surface-vertex.mjs';
import {createWaterTriangleLaunchSource} from './water-triangle-launch.mjs';
import {createCascadeLaunchQuerySource} from './water-cascade-launch.mjs';
import {createWaterTriangleNearestSource} from './water-triangle-nearest.mjs';

// Five input words plus one result word. Packing and traversal are separate so
// the traversal stays within the portable eight-storage-buffer stage limit.
export const CASCADE_REFLECTION_ADMISSION_BYTES=96;
export const CASCADE_REFLECTION_WAVE_HIT_BYTES=96;
const record=/* wgsl */`
struct CascadeReflectionAdmission {
  spec:vec4u, bary:vec4f, position:vec4f, direction:vec4f, stamp:vec4u, result:vec4u,
}
`;
const guards=['reflectionEndpointFinite','reflectionEndpointQueueValid','reflectionEndpointAccepted']
  .map(name=>extractUniqueFunction(waterReflectionEndpointResolveSource,name)).join('\n');

/** Actual opaque distance bounds the local accepted-mesh check. This does not
 * certify a global medium or eliminate affine world-frame rounding error. */
export const cascadeReflectionAdmissionPrepareSource=worldRayQueueDeclarations({group:0,readOnly:true})
  +waterReflectionQueueFrameSource+record+/* wgsl */`
@group(0) @binding(1) var<uniform> reflectionQueueFrame:WaterReflectionQueueFrame;
@group(0) @binding(2) var<storage,read> reflectionEndpoints:array<vec4u>;
@group(0) @binding(3) var reflectionWitness:texture_2d<u32>;
@group(0) @binding(4) var<uniform> reflectionExpectedEndpoint:vec4u;
@group(0) @binding(5) var<storage,read_write> admissions:array<CascadeReflectionAdmission>;
@group(0) @binding(6) var reflectionDirections:texture_2d<f32>;
@group(0) @binding(7) var<uniform> admissionLimits:vec4u;
`+guards+/* wgsl */`
@compute @workgroup_size(64) fn cascadeReflectionPrepareMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&admissions)){return;}
  let frame=reflectionQueueFrame.extentSerial;
  var q:CascadeReflectionAdmission;
  q.result=vec4u(frame.w,frame.z,i+1u,0u);admissions[i]=q;
  if(!reflectionEndpointAccepted(i)||any(admissionLimits.zw!=vec2u(0u))
    ||admissionLimits.x==0u||admissionLimits.x>4096u||admissionLimits.y==0u||admissionLimits.y>65536u
    ||any(textureDimensions(reflectionWitness)!=frame.xy)||any(textureDimensions(reflectionDirections)!=frame.xy)){return;}
  let request=worldRayQueue.records[i];
  let pixel=vec2i(i32(request.destination.x%frame.x),i32(request.destination.x/frame.x));
  let witness=textureLoad(reflectionWitness,pixel,0);
  let ray=textureLoad(reflectionDirections,pixel,0);
  let distance=bitcast<f32>(reflectionEndpoints[i*11u+2u].x);
  if(bitcast<u32>(ray.w)!=request.destination.w||!reflectionEndpointFinite(ray)
    ||abs(dot(ray.xyz,ray.xyz)-1.0)>1e-4||!(distance>0.0)||distance>request.directionRange.w
    ||!reflectionEndpointFinite(vec4f(distance))){return;}
  q.spec=vec4u(witness.x,1u,admissionLimits.xy);
  q.bary=vec4f(bitcast<vec3f>(witness.yzw),0.0);
  q.direction=vec4f(ray.xyz,distance);
  q.stamp=vec4u(frame.w,frame.z,i+1u,1u);
  admissions[i]=q;
}
`;

export function createCascadeReflectionAdmissionQuerySource({foldedSurface=false,nearestSurface=false,workDiagnostics=false}={}){
  if(typeof nearestSurface!=='boolean')throw TypeError('cascade nearest reflection mode');
  if(typeof workDiagnostics!=='boolean'||workDiagnostics&&!nearestSurface)throw TypeError('cascade nearest work diagnostics');
  const canonical=createCascadeLaunchQuerySource({foldedSurface});
  return waterGeneratedSurfaceMeshSource+/* wgsl */`
@group(0) @binding(4) var<storage,read> generatedIndices:array<u32>;
`+(nearestSurface?createWaterTriangleNearestSource({group:1,foldedSurface,workDiagnostics}):createWaterTriangleLaunchSource({group:1,foldedSurface}))+record
    +extractUniqueStruct(canonical,'CascadeSupport')+extractUniqueStruct(canonical,'CascadeLaunchExpected')+/* wgsl */`
@group(2) @binding(0) var<storage,read_write> admissions:array<CascadeReflectionAdmission>;
@group(2) @binding(1) var<uniform> launchSupport:CascadeSupport;
@group(2) @binding(2) var<uniform> launchExpected:CascadeLaunchExpected;
${nearestSurface?`struct CascadeReflectionWaveHit { ids:vec4u, hit:WaterTriangleNearest }
@group(2) @binding(3) var<storage,read_write> reflectionWaveHits:array<CascadeReflectionWaveHit>;`:''}
`+extractUniqueFunction(canonical,'cascadeSupportContains')+/* wgsl */`
@compute @workgroup_size(32) fn cascadeReflectionAdmissionMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&admissions)){return;}
  let q=admissions[i];
  admissions[i].result=vec4u(launchExpected.ids.xy,i+1u,0u);
  ${nearestSurface?`if(i>=arrayLength(&reflectionWaveHits)){return;}
  var initial:CascadeReflectionWaveHit;initial.ids=vec4u(launchExpected.ids.xy,i+1u,0u);
  reflectionWaveHits[i]=initial;`:''}
  if(any(q.stamp!=vec4u(launchExpected.ids.xy,i+1u,1u))||q.spec.y!=1u
    ||q.bary.w!=0.0||any(q.position!=vec4f(0.0))){return;}
  if(q.spec.x>=arrayLength(&generatedIndices)/3u){return;}
  let at=q.spec.x*3u;
  let ids=vec3u(generatedIndices[at],generatedIndices[at+1u],generatedIndices[at+2u]);
  if(any(ids>=vec3u(generatedMesh.vertexCount))||any(ids>=vec3u(arrayLength(&generatedVertices)))){return;}
  let a=generatedVertices[ids.x].position.xyz;
  let b=generatedVertices[ids.y].position.xyz;
  let c=generatedVertices[ids.z].position.xyz;
  let sum=q.bary.x+q.bary.y+q.bary.z;if(!(sum>0.0)){return;}
  let point=a+(b-a)*(q.bary.y/sum)+(c-a)*(q.bary.z/sum);
  let witness=waterRasterWitness(q.spec.x,q.bary.xyz,point);if(witness.valid!=1u){return;}
  let origin=triangleIAffine(a,b,c,witness.uv);
  if(!cascadeSupportContains(origin,q.direction.xyz,q.direction.w)){return;}
  ${nearestSurface?`let nearest=waterTriangleNearest(q.spec.x,q.bary.xyz,point,q.direction.xyz,true,q.direction.w,q.spec.z,q.spec.w);
  reflectionWaveHits[i]=CascadeReflectionWaveHit(vec4u(launchExpected.ids.xy,i+1u,nearest.state),nearest);
  let result=nearest.state;`:'let result=waterTriangleLaunch(q.spec.x,q.bary.xyz,point,q.direction.xyz,true,q.direction.w,q.spec.z,q.spec.w);'}
  admissions[i].result=vec4u(launchExpected.ids.xy,i+1u,result);
}
`;
}
