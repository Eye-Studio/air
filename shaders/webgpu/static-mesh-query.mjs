/** Standalone software BVH intersection. No lighting/atmosphere/texture lookup.
 * Geometry packet reuses the existing32B-node/64B-triangle ABI. Rays are local
 * metres/unit direction; tMin>=1mm matches the shared triangle predicate. */
export function createStaticMeshQueryWGSL(triangleSource){
 if(typeof triangleSource!=='string'||!triangleSource.startsWith('fn intersectTriangle(')
   ||/@group|@binding|@compute/.test(triangleSource))throw TypeError('Canonical triangle predicate required');
 return triangleSource.replace('fn intersectTriangle(','fn meshQueryTriangle(')+`
struct MeshQueryFrame { counts:vec4u, limits:vec4u, };
struct MeshQueryRay { origin:vec4f, direction:vec4f, };
struct MeshQueryResult { hit:vec4f, normalMaterial:vec4f, uvStatus:vec4f, work:vec4u, };
@group(0) @binding(0) var<uniform> frame:MeshQueryFrame;
@group(0) @binding(1) var<storage,read> geometry:array<f32>;
@group(0) @binding(2) var<storage,read> normals:array<f32>;
@group(0) @binding(3) var<storage,read> rays:array<MeshQueryRay>;
@group(0) @binding(4) var<storage,read_write> results:array<MeshQueryResult>;
fn meshQueryVec3(offset:u32)->vec3f{return vec3f(geometry[offset],geometry[offset+1u],geometry[offset+2u]);}
fn meshQueryNormal(offset:u32)->vec3f{return vec3f(normals[offset],normals[offset+1u],normals[offset+2u]);}
fn meshQuerySlab(o:vec3f,d:vec3f,lo:vec3f,hi:vec3f,minimum:f32,maximum:f32)->bool{
 var begin=minimum;var end=maximum;
 for(var k=0u;k<3u;k++){
  if(abs(d[k])<1e-20){if(o[k]<lo[k]||o[k]>hi[k]){return false;}}
  else{let a=(lo[k]-o[k])/d[k];let b=(hi[k]-o[k])/d[k];begin=max(begin,min(a,b));end=min(end,max(a,b));}
 }
 return end>=begin;
}
@compute @workgroup_size(64) fn staticMeshQueryMain(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;if(gid.y!=0u||gid.z!=0u||i>=frame.counts.w||i>=arrayLength(&rays)||i>=arrayLength(&results)){return;}
 var out:MeshQueryResult;out.hit=vec4f(-1.0,0.0,0.0,-1.0);out.normalMaterial.w=-1.0;out.work.w=1u;
 let ray=rays[i];let o=ray.origin.xyz;let d=ray.direction.xyz;let minimum=ray.origin.w;let maximum=ray.direction.w;
 if(!all(abs(o)<vec3f(1e8))||!all(abs(d)<=vec3f(1.001))||abs(dot(d,d)-1.0)>0.002
  ||!(minimum>=0.001)||!(maximum>minimum)||!(maximum<=1e9)){
  out.uvStatus.w=2.0;results[i]=out;return;
 }
 let nodes=frame.counts.x;let triBase=frame.counts.y;let triangles=frame.counts.z;
 if(nodes==0u||nodes>262143u||triangles==0u||triangles>131072u||triBase!=nodes*8u
  ||arrayLength(&geometry)!=triBase+triangles*16u||arrayLength(&normals)!=triangles*12u){
  out.uvStatus.w=2.0;results[i]=out;return;
 }
 var node=0u;var best=maximum;var nearest=-1i;var bary=vec2f(0.0);
 loop{
  if(node>=nodes){break;}
  if(out.work.x>=frame.limits.x){out.uvStatus.w=3.0;results[i]=out;return;}
  out.work.x++;
  let base=node*8u;let lo=meshQueryVec3(base);let hi=meshQueryVec3(base+4u);
  let escapeValue=geometry[base+3u];let triValue=geometry[base+7u];
  if(!(escapeValue>f32(node))||!(escapeValue<=f32(nodes))||floor(escapeValue)!=escapeValue
   ||!all(abs(lo)<vec3f(1e8))||!all(abs(hi)<vec3f(1e8))||any(lo>hi)
   ||!(triValue>=-1.0)||!(triValue<f32(triangles))||floor(triValue)!=triValue){
   out.uvStatus.w=2.0;results[i]=out;return;
  }
  if(!meshQuerySlab(o,d,lo,hi,minimum,best)){node=u32(escapeValue);continue;}
  if(triValue<0.0){node++;continue;}
  let tri=u32(triValue);let t=triBase+tri*16u;
  let p0=meshQueryVec3(t);let p1=meshQueryVec3(t+3u);let p2=meshQueryVec3(t+6u);
  out.work.y++;let hit=meshQueryTriangle(o,d,p0,p1,p2);
  if(hit.w>0.5&&hit.x>minimum&&(hit.x<best||(hit.x==best&&nearest>=0&&i32(tri)<nearest))){
   nearest=i32(tri);best=hit.x;bary=hit.yz;
   if(frame.limits.y!=0u){break;}
  }
  node=u32(escapeValue);
 }
 if(nearest>=0){
  let tri=u32(nearest);let t=triBase+tri*16u;let weight=1.0-bary.x-bary.y;
  let flat=cross(meshQueryVec3(t+3u)-meshQueryVec3(t),meshQueryVec3(t+6u)-meshQueryVec3(t));
  let interpolated=meshQueryNormal(tri*12u)*weight+meshQueryNormal(tri*12u+3u)*bary.x+meshQueryNormal(tri*12u+6u)*bary.y;
  let n=normalize(select(flat,interpolated,dot(interpolated,interpolated)>1e-12));
  let uv0=vec2f(geometry[t+9u],geometry[t+10u]);let uv1=vec2f(geometry[t+11u],geometry[t+12u]);let uv2=vec2f(geometry[t+13u],geometry[t+14u]);
  out.hit=vec4f(best,bary,f32(nearest));out.normalMaterial=vec4f(n,geometry[t+15u]);
  out.uvStatus=vec4f(uv0*weight+uv1*bary.x+uv2*bary.y,select(-1.0,1.0,dot(flat,d)<0.0),1.0);
 }
 results[i]=out;
}
`;
}
