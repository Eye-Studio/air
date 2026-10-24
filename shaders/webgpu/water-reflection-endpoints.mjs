import {worldRayQueueDeclarations} from '../../engine/render/world-ray-queue-contract.mjs';
import {WORLD_RAY_GPU_REQUEST_WGSL} from '../../engine/render/world-ray-endpoint-source.mjs';
import {waterReflectionQueueFrameSource} from './water-reflection-queue.mjs';

// Replaces only scene radiance retrieval for the existing approximate reflection
// queue. Neither these requests nor opaque endpoints certify a water-free segment.
const sharedSource=worldRayQueueDeclarations({group:0,readOnly:true})+waterReflectionQueueFrameSource+/* wgsl */`
@group(0) @binding(1) var<uniform> reflectionQueueFrame:WaterReflectionQueueFrame;
fn reflectionEndpointFinite(v:vec4f)->bool {
  return all((bitcast<vec4u>(v)&vec4u(0x7f800000u))!=vec4u(0x7f800000u));
}
fn reflectionEndpointQueueValid(slot:u32)->bool {
  let frame=reflectionQueueFrame.extentSerial;
  if(any(frame==vec4u(0u))||worldRayQueue.version!=1u
    ||worldRayQueue.owner!=frame.w||worldRayQueue.serial!=frame.z
    ||any(worldRayQueue.extent!=frame.xy)){return false;}
  if(slot>=min(worldRayQueue.count,min(worldRayQueue.capacity,arrayLength(&worldRayQueue.records)))){return false;}
  let record=worldRayQueue.records[slot];
  if(record.destination.x/frame.x>=frame.y||record.destination.y!=frame.z
    ||record.destination.z!=slot+1u){return false;}
  let distance=bitcast<f32>(record.destination.w);
  return reflectionEndpointFinite(record.originRange)&&record.originRange.w==0.0
    &&reflectionEndpointFinite(record.directionRange)&&record.directionRange.w>0.0
    &&abs(length(record.directionRange.xyz)-1.0)<=1.0e-5
    &&reflectionEndpointFinite(record.reflectionWeight)
    &&record.reflectionWeight.w>0.0&&record.reflectionWeight.w<=1.0
    &&reflectionEndpointFinite(vec4f(distance))&&distance>0.0;
}
`;

export const waterReflectionEndpointRequestsSource=sharedSource+WORLD_RAY_GPU_REQUEST_WGSL+/* wgsl */`
@group(0) @binding(2) var<storage,read_write> reflectionEndpointRequests:array<WorldEndpointGpuRequest>;
@compute @workgroup_size(64)
fn waterReflectionEndpointRequestsMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&reflectionEndpointRequests)){return;}
  let frame=reflectionQueueFrame.extentSerial;
  reflectionEndpointRequests[i]=WorldEndpointGpuRequest(vec4f(0.0),vec4f(0.0),vec4u(frame.w,frame.z,i+1u,0u));
  if(!reflectionEndpointQueueValid(i)){return;}
  let record=worldRayQueue.records[i];
  reflectionEndpointRequests[i]=WorldEndpointGpuRequest(record.originRange,record.directionRange,vec4u(frame.w,frame.z,i+1u,1u));
}
`;

export function createWaterReflectionEndpointResolveSource({admission=false,waveContinuation=false}={}){
  if(typeof admission!=='boolean')throw TypeError('reflection admission mode');
  if(typeof waveContinuation!=='boolean'||waveContinuation&&!admission)throw TypeError('wave continuation requires admission');
  return sharedSource+/* wgsl */`
@group(0) @binding(2) var reflectionFinalMetric:texture_2d<f32>;
@group(0) @binding(3) var<storage,read> reflectionEndpoints:array<vec4u>;
@group(0) @binding(4) var<uniform> reflectionExpectedEndpoint:vec4u;
${admission?'@group(0) @binding(5) var<storage,read> reflectionAdmission:array<vec4u>;':''}
${waveContinuation?'@group(0) @binding(6) var<storage,read> reflectionWaveRadiance:array<vec4u>;':''}
struct ReflectionEndpointVertex {
  @builtin(position) position:vec4f,
  @location(0) @interpolate(flat) slot:u32,
}
fn reflectionEndpointAccepted(slot:u32)->bool {
  if(!reflectionEndpointQueueValid(slot)){return false;}
  let expected=reflectionExpectedEndpoint;
  let words=arrayLength(&reflectionEndpoints);
  if(any(expected.xy==vec2u(0u))||expected.w!=0u||words%11u!=0u
    ||expected.z!=words/11u||slot>=expected.z){return false;}
  let base=slot*11u;
  // Shared WorldRayEndpoint176: two ray words, Hit96, outcome, radiance, IDs.
  if(reflectionEndpoints[base+8u].x!=1u
    ||any(reflectionEndpoints[base+10u]!=vec4u(slot,expected.y,slot+1u,expected.x))){return false;}
  ${admission?waveContinuation?`if(arrayLength(&reflectionAdmission)!=expected.z*6u){return false;}
  let admission=reflectionAdmission[slot*6u+5u];
  let identity=vec3u(reflectionQueueFrame.extentSerial.wz,slot+1u);
  if(any(admission.xyz!=identity)){return false;}
  if(admission.w!=1u){
    if(admission.w!=2u||arrayLength(&reflectionWaveRadiance)!=expected.z*2u
      ||any(reflectionWaveRadiance[slot*2u]!=vec4u(identity,1u))){return false;}
  }`:`if(arrayLength(&reflectionAdmission)!=expected.z*6u
    ||any(reflectionAdmission[slot*6u+5u]!=vec4u(reflectionQueueFrame.extentSerial.wz,slot+1u,1u))){return false;}`:''}
  let record=worldRayQueue.records[slot];
  return all(reflectionEndpoints[base]==bitcast<vec4u>(record.originRange))
    &&all(reflectionEndpoints[base+1u]==bitcast<vec4u>(record.directionRange));
}
@vertex fn waterReflectionEndpointResolveVS(@builtin(vertex_index) vertex:u32,
  @builtin(instance_index) slot:u32)->ReflectionEndpointVertex {
  if(!reflectionEndpointAccepted(slot)||vertex>=6u){return ReflectionEndpointVertex(vec4f(2.0,2.0,2.0,1.0),slot);}
  let frame=reflectionQueueFrame.extentSerial;
  let pixel=worldRayQueue.records[slot].destination.x;
  let offsets=array<vec2f,6>(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
  let uv=(vec2f(f32(pixel%frame.x),f32(pixel/frame.x))+offsets[vertex])/vec2f(frame.xy);
  return ReflectionEndpointVertex(vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,0.0,1.0),slot);
}
@fragment fn waterReflectionEndpointResolveFS(input:ReflectionEndpointVertex)->@location(0) vec4f {
  if(!reflectionEndpointAccepted(input.slot)){discard;}
  let frame=reflectionQueueFrame.extentSerial;
  let record=worldRayQueue.records[input.slot];
  let pixel=vec2u(record.destination.x%frame.x,record.destination.x/frame.x);
  if(any(vec2u(input.position.xy)!=pixel)||any(textureDimensions(reflectionFinalMetric)!=frame.xy)){discard;}
  if(bitcast<u32>(textureLoad(reflectionFinalMetric,vec2i(pixel),0).w)!=record.destination.w){discard;}
  ${waveContinuation?'var':'let'} radiance=bitcast<vec4f>(reflectionEndpoints[input.slot*11u+9u]);
  ${waveContinuation?'if(reflectionAdmission[input.slot*6u+5u].w==2u){radiance=bitcast<vec4f>(reflectionWaveRadiance[input.slot*2u+1u]);}':''}
  if(!reflectionEndpointFinite(radiance)){discard;}
  let delta=radiance.xyz*record.reflectionWeight.w-record.reflectionWeight.xyz;
  if(!reflectionEndpointFinite(vec4f(delta,0.0))||any(abs(delta)>vec3f(65504.0))){discard;}
  return vec4f(delta,0.0);
}
`;
}
export const waterReflectionEndpointResolveSource=createWaterReflectionEndpointResolveSource();
