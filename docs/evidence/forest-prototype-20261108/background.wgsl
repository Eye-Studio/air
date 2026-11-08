
struct Frame { size:vec4u, camera:vec4f, forward:vec4f, right:vec4f, up:vec4f, optics:vec4f, worldUp:vec4f };
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var colorOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(2) var hitOut:texture_storage_2d<rgba32float,write>;
@group(0) @binding(3) var materialOut:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn backgroundMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=frame.size.xy)){return;}
 let uv=(vec2f(gid.xy)+.5-.5*vec2f(frame.size.xy))/f32(frame.size.y)*vec2f(1,-1);
 let rd=normalize(frame.forward.xyz+frame.optics.x*(uv.x*frame.right.xyz+uv.y*frame.up.xyz));
 var distance=-1.0;var normal=vec3f(0);var rgb=mix(vec3f(.13,.16,.18),vec3f(.10,.16,.25),clamp(rd.y,0.0,1.0));
 if(rd.y<-.000001){let t=-frame.camera.y/rd.y;if(t>0){distance=t;normal=frame.worldUp.xyz;rgb=vec3f(.035,.045,.025);}}
 var alpha=-1.0;if(distance>0){alpha=log2(1+distance);}
 textureStore(colorOut,gid.xy,vec4f(rgb,alpha));textureStore(hitOut,gid.xy,vec4f(normal,distance));
 textureStore(materialOut,gid.xy,vec4f(0,0,0,-1));
}