/** Shared skeletal deformation; body placement and presented history stay outside. */
export function createCharacterSkinWGSL({ validateOutput = false } = {}) {
  if (typeof validateOutput !== 'boolean') throw TypeError('Character skin output validation capability');
  const source = `
struct SkinBindVertex {
  position:vec3f, mask:u32,
  normal:vec4f, indices:vec4u, weights:vec4f,
}
struct SkinPose {
  bindInverse:mat4x4f, meshWorld:mat4x4f,
  vertexCount:u32, boneCount:u32, reserved0:u32, reserved1:u32,
}
@group(0) @binding(0) var<storage,read> skinBind:array<SkinBindVertex>;
@group(0) @binding(1) var<storage,read> skinBones:array<mat4x4f>;
@group(0) @binding(2) var<uniform> skinPose:SkinPose;
@group(0) @binding(3) var<storage,read_write> skinPositions:array<f32>;
@group(0) @binding(4) var<storage,read_write> skinNormals:array<f32>;
fn skinPoint(m:mat4x4f,p:vec3f)->vec3f {
  return m[0].xyz*p.x+m[1].xyz*p.y+m[2].xyz*p.z+m[3].xyz;
}
fn skinDirection(m:mat4x4f,p:vec3f)->vec3f {
  return m[0].xyz*p.x+m[1].xyz*p.y+m[2].xyz*p.z;
}
@compute @workgroup_size(64)
fn skinMain(@builtin(global_invocation_id) id:vec3u) {
  let i=id.x;
  if(i>=skinPose.vertexCount || i>=arrayLength(&skinBind)) {return;}
  let at=i*3u;
  if(at+2u>=arrayLength(&skinPositions) || at+2u>=arrayLength(&skinNormals)) {return;}
  let v=skinBind[i];
  var p=vec3f(0.0);var n=vec3f(0.0);
  for(var j=0u;j<4u;j++) {
    if((v.mask & (1u<<j))==0u) {continue;}
    let index=v.indices[j];
    if(index>=skinPose.boneCount || index>=arrayLength(&skinBones)) {return;}
    let bone=skinBones[index];let weight=v.weights[j];
    p+=skinPoint(bone,v.position)*weight;
    n+=skinDirection(bone,v.normal.xyz)*weight;
  }
  p=skinPoint(skinPose.meshWorld,skinPoint(skinPose.bindInverse,p));
  n=skinDirection(skinPose.meshWorld,skinDirection(skinPose.bindInverse,n));
  let scale=max(abs(n.x),max(abs(n.y),abs(n.z)));
  if(scale>0.0) {let scaled=n/scale;n=scaled/length(scaled);}
  skinPositions[at]=p.x;skinPositions[at+1u]=p.y;skinPositions[at+2u]=p.z;
  skinNormals[at]=n.x;skinNormals[at+1u]=n.y;skinNormals[at+2u]=n.z;
}
`;
  if (!validateOutput) return source;
  return source.replace('fn skinPoint(', '@group(0) @binding(5) var<storage,read_write> skinStatus:atomic<u32>;\nfn skinPoint(')
    .replace('if(index>=skinPose.boneCount || index>=arrayLength(&skinBones)) {return;}',
      'if(index>=skinPose.boneCount || index>=arrayLength(&skinBones)) {atomicOr(&skinStatus,2u);return;}')
    .replace('  skinPositions[at]=p.x;', `  if(!all(abs(p)<=vec3f(1e30)) || !all(abs(n)<=vec3f(1.0001))) {atomicOr(&skinStatus,1u);}
  skinPositions[at]=p.x;`);
}
