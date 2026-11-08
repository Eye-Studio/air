@group(0) @binding(0) var material:texture_2d<f32>;
@group(0) @binding(1) var demandOut:texture_storage_2d<r32uint,write>;
var<workgroup> selected:atomic<u32>;
@compute @workgroup_size(8,8) fn demandMain(@builtin(global_invocation_id) gid:vec3u,@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) local:u32){
 if(any(group.xy>=textureDimensions(demandOut))){return;}
 if(local==0u){atomicStore(&selected,0u);} workgroupBarrier();
 if(all(gid.xy<textureDimensions(material))){
  let flags=textureLoad(material,vec2i(gid.xy),0).b;
  if(!(flags>=0.0)||!(flags<=65504.0)){atomicOr(&selected,1u);}
  else if((u32(flags+.01)&2u)!=0u){atomicOr(&selected,1u);}
 } workgroupBarrier();
 if(local==0u){textureStore(demandOut,vec2i(group.xy),vec4u(atomicLoad(&selected),0u,0u,0u));}
}