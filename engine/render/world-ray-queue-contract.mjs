export const WORLD_RAY_QUEUE_HEADER_BYTES=32;
export const WORLD_RAY_QUEUE_RECORD_BYTES=96;

/** One SSBO shared by raster producer, canonical scene query and HDR resolve. */
export function worldRayQueueDeclarations({group=1,binding=0,readOnly=false}={}){
  if(!Number.isSafeInteger(group)||group<0||!Number.isSafeInteger(binding)||binding<0||typeof readOnly!=='boolean')throw TypeError('World ray queue binding');
  return `
struct WorldRayQueueRecord {
  originRange:vec4f,
  directionRange:vec4f,
  normalDistance:vec4f,
  outcome:vec4u,
  reflectionWeight:vec4f,
  destination:vec4u,
}
struct WorldRayQueue {
  count:${readOnly?'u32':'atomic<u32>'},
  overflow:${readOnly?'u32':'atomic<u32>'},
  capacity:u32,
  serial:u32,
  extent:vec2u,
  owner:u32,
  version:u32,
  records:array<WorldRayQueueRecord>,
}
@group(${group}) @binding(${binding}) var<storage,${readOnly?'read':'read_write'}> worldRayQueue:WorldRayQueue;
`;
}
