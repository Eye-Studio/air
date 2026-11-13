struct Hit {
  t: f32,
  normal: vec3f,
  color: vec3f,
  reflectivity: f32,
  roughness: f32,
  emission: f32,
  isGravityBody: f32,
  isCharacter: f32,
  isRing: f32,
  isWater: f32,
  uv: vec2f,
  // Authoritative sphere slot; -1 = non-sphere (never approximate by surface distance).
  sphereId: f32,
};fn unpackHitFlags(flags: f32) -> vec4f {
  let f = flags + 0.01;
  return vec4f(
    select(0.0, 1.0, f32(i32(f) % 2) == 1),
    select(0.0, 1.0, f32(i32(f) / 2) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 4) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 8) % 2 == 1)
  );
}@group(0) @binding(0) var gbufHit0: texture_storage_2d<rgba32float, read>;
@group(0) @binding(1) var gbufHit1: texture_storage_2d<rgba32float, read>;
@group(0) @binding(2) var gbufHit2: texture_storage_2d<rgba32float, read>;
@group(0) @binding(3) var gbufHit3: texture_storage_2d<rgba32float, read>;
fn proRasterRigidFlag(flags: f32) -> bool {
  return (i32(flags + 0.01) & 64) != 0;
}
fn loadPrimaryHit(pixel: vec2i) -> Hit {
  let h0 = textureLoad(gbufHit0, pixel);
  let h1 = textureLoad(gbufHit1, pixel);
  let h2 = textureLoad(gbufHit2, pixel);
  let h3 = textureLoad(gbufHit3, pixel);
  let flags = unpackHitFlags(h2.b);
  let rigid = proRasterRigidFlag(h2.b);
  return Hit(
    h0.w,
    h0.xyz,
    select(h1.xyz, vec3f(1.0), rigid),
    select(h1.w, 0.04, rigid),
    select(select(h2.r, 1.0, flags.y > 0.5), clamp(-h2.a - 2.0, 0.04, 1.0), rigid),
    select(select(h2.g, 0.0, flags.y > 0.5), 0.0, rigid),
    flags.x,
    flags.y,
    flags.z,
    flags.w,
    // Static primary raster writes only hit0..2; hit3 belongs to the replaced hit.
    select(h3.xy, vec2f(0.0), rigid || h2.b == 128.0),
    select(h2.a, -1.0, rigid)
  );
}

@group(0) @binding(4) var<storage,read_write> result:array<vec4f>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id:vec3u){
 let hit=loadPrimaryHit(vec2i(i32(id.x),0));let i=id.x*4u;
 result[i]=vec4f(hit.color,hit.reflectivity);result[i+1u]=vec4f(hit.normal,hit.t);
 result[i+2u]=vec4f(hit.uv,hit.roughness,hit.emission);
 result[i+3u]=vec4f(hit.isGravityBody,hit.isCharacter,hit.isRing,hit.sphereId);
}