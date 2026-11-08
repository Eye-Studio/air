
struct HouseSkyRay { origin:vec4f, direction:vec4f }
@group(1) @binding(10) var<storage,read> houseSkyRays:array<HouseSkyRay>;
@group(1) @binding(11) var<storage,read_write> houseSkyResults:array<vec4f>;
@compute @workgroup_size(32) fn houseSkyMain(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;
 if(i>=arrayLength(&houseSkyRays)){return;}
 let ro=houseSkyRays[i].origin.xyz;
 let rd=normalize(houseSkyRays[i].direction.xyz);
 var visible=1.0;
 for(var b=0;b<boxCount();b=b+1){
  if(intersectBox(ro,rd,boxes[b]).t>0.0){visible=0.0;break;}
 }
 for(var s=0;s<sphereCount();s=s+1){
  if(spheres[s].centerRadius.w>0.0 && intersectSphere(ro,rd,spheres[s].centerRadius.xyz,spheres[s].centerRadius.w)>0.0){visible=0.0;break;}
 }
 let sky=getDiffuseSkyColorAt(ro,rd);
 houseSkyResults[2u*i]=vec4f(sky*visible,visible);
 houseSkyResults[2u*i+1u]=vec4f(sky,1.0);
}