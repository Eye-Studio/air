export const WAVEFRONT_QUERY_BYTES=112;
export const WAVEFRONT_LINK_BYTES=24;
export const WAVEFRONT_HIT_BYTES=96;
export const WAVEFRONT_HEADER_BYTES=32;
export const WAVEFRONT_FALLBACK=0x80000000;

export const nearestWavefrontRecords=/* wgsl */`
struct WavefrontQuery { ids:vec4u, spec:vec4u, originLo:vec4f, originHi:vec4f, direction:vec4f, links:vec4u, counts:vec4u }
struct WavefrontLink { query:u32, triangle:u32, next:u32, serial:u32, visits:u32, tested:u32 }
struct WavefrontQueue {
  count:atomic<u32>, capacity:u32, owner:u32, serial:u32,
  fallbacks:atomic<u32>, pad0:u32, pad1:u32, pad2:u32, records:array<WavefrontLink>,
}
struct WavefrontHit { ids:vec4u, hit:WaterTriangleNearest }
fn wavefrontCollectedContextValid(q:WavefrontQuery)->bool {
  if(q.ids.w==2u){return all(q.counts.zw==vec2u(0u));}
  if(q.ids.w!=4u||q.counts.w!=0u){return false;}
  if(q.counts.z==1u){return q.counts.x==q.spec.z;}
  if(q.counts.z==2u){return q.counts.y==q.spec.w;}
  return false;
}
`;

export function createNearestWavefrontPlan({queryCapacity,candidateCapacity,maxStorageBufferBindingSize=134217728,
  maxBufferSize=268435456,maxComputeWorkgroupsPerDimension=65535}={}){
  const integer=v=>Number.isSafeInteger(v)&&v>0;
  if(!integer(queryCapacity)||queryCapacity>1048576||queryCapacity*2048>0xffffffff
    ||![maxStorageBufferBindingSize,maxBufferSize,maxComputeWorkgroupsPerDimension].every(integer))throw RangeError('wavefront query capacity/limits');
  const maxCandidate=Math.min(Math.floor(maxStorageBufferBindingSize/WAVEFRONT_HIT_BYTES),
    Math.floor(maxBufferSize/WAVEFRONT_HIT_BYTES),Math.floor((maxStorageBufferBindingSize-WAVEFRONT_HEADER_BYTES)/WAVEFRONT_LINK_BYTES),
    Math.floor((maxBufferSize-WAVEFRONT_HEADER_BYTES)/WAVEFRONT_LINK_BYTES),maxComputeWorkgroupsPerDimension*64);
  candidateCapacity??=Math.min(queryCapacity*2,maxCandidate);
  if(!integer(candidateCapacity)||candidateCapacity>maxCandidate||Math.ceil(queryCapacity/32)>maxComputeWorkgroupsPerDimension
    ||queryCapacity*WAVEFRONT_QUERY_BYTES>Math.min(maxStorageBufferBindingSize,maxBufferSize))throw RangeError('wavefront candidate capacity/limits');
  return Object.freeze({queryCapacity,candidateCapacity,queryBytes:queryCapacity*WAVEFRONT_QUERY_BYTES,
    queueBytes:WAVEFRONT_HEADER_BYTES+candidateCapacity*WAVEFRONT_LINK_BYTES,hitBytes:candidateCapacity*WAVEFRONT_HIT_BYTES,
    uniform:Object.freeze([candidateCapacity,queryCapacity,256,2048])});
}
