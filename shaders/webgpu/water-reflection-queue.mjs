import {worldRayQueueDeclarations} from '../../engine/render/world-ray-queue-contract.mjs';
import {screenReflectionConfidenceSource} from '../../engine/render/screen-reflection-confidence.mjs';
import {waterOpticalCacheRecordSource} from '../../engine/water/optical-cache-record.mjs';
import {waterGeneratedSurfaceMeshSource} from './water-surface-vertex.mjs';
import {createWaterRasterWitnessSource} from './water-raster-witness.mjs';

export const waterReflectionQueueFrameSource=`
struct WaterReflectionQueueFrame {
  normalToRender:mat4x4f,
  viewProjection:mat4x4f,
  originToRender:vec4f,
  eyeTolerance:vec4f,
  extentSerial:vec4u,
  inverseViewProjection:mat4x4f,
}
`;

export const waterReflectionQueueProducerSource=`
var<private> singleReflectionQueryStatus:u32;
var<private> reflectionRequestRay:vec4f;
var<private> reflectionRequestValue:vec4f;
fn enqueueWaterReflection(pixel:vec2i,origin:vec3f,direction:vec3f,range:f32,
  reflection:vec3f,weight:f32,surfaceDistance:f32) {
  if(!(weight>0.0)){return;}
  reflectionRequestRay=vec4f(direction,surfaceDistance);
  reflectionRequestValue=vec4f(reflection,weight);
}
`;

export function createWaterReflectionQueueCompactSource({triangleWitness=false}={}){
  if(typeof triangleWitness!=='boolean')throw TypeError('reflection queue triangleWitness must be boolean');
  const witnessSource=triangleWitness?waterGeneratedSurfaceMeshSource
    .replace('@binding(0)','@binding(6)').replace('@binding(1)','@binding(7)').replace('@binding(2)','@binding(8)')+`
@group(0) @binding(5) var reflectionRequestWitness:texture_2d<u32>;
@group(0) @binding(9) var<storage,read> generatedIndices:array<u32>;
`+createWaterRasterWitnessSource({foldedSurface:true})+`
fn reflectionRasterWitness(pixel:vec2i)->WaterRasterWitness {
  let packed=textureLoad(reflectionRequestWitness,pixel,0);
  let triangle=packed.x;let bary=bitcast<vec3f>(packed.yzw);
  var unknown:WaterRasterWitness;
  // Bounds checks only for safe reconstruction; canonical witness owns validity.
  let count=arrayLength(&generatedIndices);
  if(count%3u!=0u||triangle>=count/3u){return unknown;}
  let ids=vec3u(generatedIndices[triangle*3u],generatedIndices[triangle*3u+1u],generatedIndices[triangle*3u+2u]);
  if(any(ids>=vec3u(arrayLength(&generatedVertices)))){return unknown;}
  let a=generatedVertices[ids.x].position.xyz;
  let b=generatedVertices[ids.y].position.xyz;let c=generatedVertices[ids.z].position.xyz;
  let uv=bary.yz/(bary.x+bary.y+bary.z);
  return waterRasterWitness(triangle,bary,a+(b-a)*uv.x+(c-a)*uv.y);
}
`:'';
  return worldRayQueueDeclarations({group:0})+waterReflectionQueueFrameSource+waterOpticalCacheRecordSource+witnessSource+`
@group(0) @binding(1) var<uniform> reflectionQueueFrame:WaterReflectionQueueFrame;
@group(0) @binding(2) var reflectionRequestDirections:texture_2d<f32>;
@group(0) @binding(3) var reflectionRequestWeights:texture_2d<u32>;
@group(0) @binding(4) var reflectionRequestMetric:texture_2d<f32>;
var<workgroup> reflectionRequestMasks:array<u32,64>;
var<workgroup> reflectionRequestBase:u32;
@compute @workgroup_size(64) fn waterReflectionCompactMain(@builtin(global_invocation_id) gid:vec3u,
  @builtin(local_invocation_index) lane:u32){
  let frame=reflectionQueueFrame.extentSerial;
  var eligible=false;var ray=vec4f(0.0);var weight=vec4f(0.0);var pixel=vec2i(0);var payloadFinite=false;${triangleWitness?'\n  var rasterWitness:WaterRasterWitness;':''}
  if(frame.x>0u&&frame.y>0u&&worldRayQueue.version==1u&&worldRayQueue.serial==frame.z
    &&worldRayQueue.owner==frame.w&&all(worldRayQueue.extent==frame.xy)&&gid.x/frame.x<frame.y){
    pixel=vec2i(i32(gid.x%frame.x),i32(gid.x/frame.x));
    ray=textureLoad(reflectionRequestDirections,pixel,0);
    let cache=textureLoad(reflectionRequestWeights,pixel,0);
    if(waterOpticalCacheValid(cache)){
      payloadFinite=waterOpticalCacheReflectionFinite(cache);
      weight.w=waterOpticalCacheCoefficient(cache);
      if(payloadFinite){weight=vec4f(waterOpticalCacheReflection(cache),weight.w);}
    }
    let visibleDistance=textureLoad(reflectionRequestMetric,pixel,0).w;
    eligible=waterOpticalCacheValid(cache)&&ray.w>0.0&&weight.w>0.0&&bitcast<u32>(visibleDistance)==bitcast<u32>(ray.w)
      &&all(abs(ray)<=vec4f(3.402823466e38));
${triangleWitness?`    rasterWitness=reflectionRasterWitness(pixel);
    eligible=eligible&&rasterWitness.valid==1u;
`:''}  }
  reflectionRequestMasks[lane]=u32(eligible);workgroupBarrier();
  if(lane==0u){
    var total=0u;for(var i=0u;i<64u;i++){total+=reflectionRequestMasks[i];}
    reflectionRequestBase=0u;
    if(total>0u){reflectionRequestBase=atomicAdd(&worldRayQueue.count,total);}
  }
  workgroupBarrier();
  if(!eligible){return;}
  var prefix=0u;for(var i=0u;i<lane;i++){prefix+=reflectionRequestMasks[i];}
  let slot=reflectionRequestBase+prefix;
  let limit=min(worldRayQueue.capacity,arrayLength(&worldRayQueue.records));
  if(slot>=limit){atomicOr(&worldRayQueue.overflow,1u);return;}
${triangleWitness?`  // Logical affine surface point, not a primary-ray/metric reconstruction.
  // This is not an outgoing-medium or world-visibility certificate.
  let origin=rasterWitness.point;`:`  let uv=(vec2f(pixel)+.5)/vec2f(frame.xy);
  let far=reflectionQueueFrame.inverseViewProjection*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,1.0,1.0);
  let eye=reflectionQueueFrame.eyeTolerance.xyz;
  // Reconstruct the actual primary pixel ray from its visible metric distance.
  let origin=eye+normalize(far.xyz/far.w-eye)*ray.w;`}
  let basis=reflectionQueueFrame.normalToRender;
  worldRayQueue.records[slot].originRange=vec4f(reflectionQueueFrame.originToRender.xyz+(basis*vec4f(origin,0.0)).xyz,0.0);
  worldRayQueue.records[slot].directionRange=vec4f((basis*vec4f(ray.xyz,0.0)).xyz,select(0.0,reflectionQueueFrame.originToRender.w,payloadFinite));
  worldRayQueue.records[slot].normalDistance=vec4f(0.0);
  worldRayQueue.records[slot].outcome=vec4u(0u);
  worldRayQueue.records[slot].reflectionWeight=weight;
  worldRayQueue.records[slot].destination=vec4u(gid.x,frame.z,slot+1u,bitcast<u32>(ray.w));
}
`;
}
export const waterReflectionQueueCompactSource=createWaterReflectionQueueCompactSource();

export const waterReflectionQueueResolveSource=worldRayQueueDeclarations({group:0,readOnly:true})+waterReflectionQueueFrameSource+screenReflectionConfidenceSource+`
@group(0) @binding(1) var<uniform> reflectionQueueFrame:WaterReflectionQueueFrame;
@group(0) @binding(2) var reflectionDryColor:texture_2d<f32>;
@group(0) @binding(3) var reflectionDryDistance:texture_2d<f32>;
@group(0) @binding(4) var reflectionFinalMetric:texture_2d<f32>;
@group(0) @binding(5) var<storage,read> reflectionDryPlanes:array<vec4f>;
struct ReflectionResolveVertex {
  @builtin(position) position:vec4f,
  @location(0) @interpolate(flat) slot:u32,
}
fn reflectionQueueRecordValid(slot:u32)->bool {
  let frame=reflectionQueueFrame.extentSerial;
  if(worldRayQueue.version!=1u||worldRayQueue.serial!=frame.z||worldRayQueue.owner!=frame.w
    ||any(worldRayQueue.extent!=frame.xy)||any(frame.xy==vec2u(0u))){return false;}
  if(slot>=min(worldRayQueue.count,min(worldRayQueue.capacity,arrayLength(&worldRayQueue.records)))){return false;}
  let record=worldRayQueue.records[slot];
  return record.destination.y==frame.z&&record.destination.z==slot+1u
    &&record.destination.x/frame.x<frame.y&&record.outcome.x==1u;
}
@vertex fn waterReflectionResolveVS(@builtin(vertex_index) vertex:u32,@builtin(instance_index) slot:u32)->ReflectionResolveVertex {
  if(!reflectionQueueRecordValid(slot)){return ReflectionResolveVertex(vec4f(2.0,2.0,2.0,1.0),slot);}
  let frame=reflectionQueueFrame.extentSerial;
  let pixel=worldRayQueue.records[slot].destination.x;
  let offsets=array<vec2f,6>(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
  let uv=(vec2f(f32(pixel%frame.x),f32(pixel/frame.x))+offsets[vertex])/vec2f(frame.xy);
  return ReflectionResolveVertex(vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,0.0,1.0),slot);
}
@fragment fn waterReflectionResolveFS(input:ReflectionResolveVertex)->@location(0) vec4f {
  if(!reflectionQueueRecordValid(input.slot)){discard;}
  let record=worldRayQueue.records[input.slot];
  let frame=reflectionQueueFrame.extentSerial;
  let destination=vec2i(i32(record.destination.x%frame.x),i32(record.destination.x/frame.x));
  if(any(vec2i(input.position.xy)!=destination)){discard;}
  // Raster fragments can enqueue before a failed late depth test. Only the
  // final visible water interface may change its reflection contribution.
  let waterDistance=textureLoad(reflectionFinalMetric,destination,0).w;
  if(bitcast<u32>(waterDistance)!=record.destination.w){discard;}
  let renderPoint=record.originRange.xyz+record.directionRange.xyz*record.normalDistance.w;
  let basis=reflectionQueueFrame.normalToRender;
  let inverseBasis=transpose(mat3x3f(basis[0].xyz,basis[1].xyz,basis[2].xyz));
  let point=inverseBasis*(renderPoint-reflectionQueueFrame.originToRender.xyz);
  let clip=reflectionQueueFrame.viewProjection*vec4f(point,1.0);
  if(!all(abs(clip)<=vec4f(3.402823466e38))||!(clip.w>0.0)){discard;}
  let ndc=clip.xyz/clip.w;
  let uv=vec2f(ndc.x*.5+.5,.5-ndc.y*.5);
  if(ndc.z<0.0||ndc.z>1.0||any(uv<vec2f(0.0))||any(uv>=vec2f(1.0))){discard;}
  let pixel=vec2i(uv*vec2f(frame.xy));let size=vec2i(frame.xy);
  if(any(pixel<vec2i(1))||any(pixel>=size-vec2i(1))){discard;}
  let at=u32(pixel.y)*frame.x+u32(pixel.x);
  if(at>=arrayLength(&reflectionDryPlanes)){discard;}
  let depth=textureLoad(reflectionDryDistance,pixel,0).x;
  let plane=reflectionDryPlanes[at];
  if(!(depth>0.0)||!all(abs(plane)<=vec4f(3.402823466e38))||abs(length(plane.xyz)-1.0)>.0002){discard;}
  let normal=inverseBasis*record.normalDistance.xyz;
  if(!(dot(normal,plane.xyz)>0.0)){discard;}
  let tolerance=max(reflectionQueueFrame.eyeTolerance.w,4.0*depth/f32(min(frame.x,frame.y)));
  let residual=abs(dot(plane.xyz,point-reflectionQueueFrame.eyeTolerance.xyz)-plane.w);
  if(!(residual<=tolerance)){discard;}
  let neighbors=vec4f(textureLoad(reflectionDryDistance,pixel+vec2i(1,0),0).x,
    textureLoad(reflectionDryDistance,pixel+vec2i(-1,0),0).x,
    textureLoad(reflectionDryDistance,pixel+vec2i(0,1),0).x,
    textureLoad(reflectionDryDistance,pixel+vec2i(0,-1),0).x);
  let support=screenReflectionConfidence(pixel,size,residual,tolerance,depth,neighbors);
  let radiance=textureLoad(reflectionDryColor,pixel,0).rgb;
  let delta=(radiance*record.reflectionWeight.w-record.reflectionWeight.xyz)*support;
  if(!all(abs(delta)<=vec3f(65504.0))){discard;}
  return vec4f(delta,0.0);
}
`;
