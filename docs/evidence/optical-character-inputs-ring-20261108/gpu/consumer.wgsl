@group(0) @binding(0) var<storage,read> geometry:array<u32>;
@group(0) @binding(1) var<uniform> policy:vec4u;
@group(0) @binding(2) var<storage,read_write> result:array<u32>;
@compute @workgroup_size(32)
fn readInputs(@builtin(global_invocation_id) id:vec3u) {
  if(id.x<28u&&id.x<arrayLength(&geometry)){result[id.x]=geometry[id.x];}
  if(id.x<4u){result[28u+id.x]=policy[id.x];}
}