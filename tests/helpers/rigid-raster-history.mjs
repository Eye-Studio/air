import assert from 'node:assert/strict';
const compact=s=>s.replace(/\s+/g,'');
// Exact reviewed addition. Keep the independent pre-rigid projection hashes.
const current=compact(`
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
    flags.x, flags.y, flags.z, flags.w,
    select(h3.xy, vec2f(0.0), rigid),
    select(h2.a, -1.0, rigid)
  );
}`);
const previous=compact(`
fn loadPrimaryHit(pixel: vec2i) -> Hit {
  let h0 = textureLoad(gbufHit0, pixel);
  let h1 = textureLoad(gbufHit1, pixel);
  let h2 = textureLoad(gbufHit2, pixel);
  let h3 = textureLoad(gbufHit3, pixel);
  let flags = unpackHitFlags(h2.b);
  return Hit(h0.w,h0.xyz,h1.xyz,h1.w,
    select(h2.r,1.0,flags.y>0.5),select(h2.g,0.0,flags.y>0.5),
    flags.x,flags.y,flags.z,flags.w,h3.xy,h2.a);
}`);
export function restoreRigidRasterHistory(source){
  const normalized=compact(source);
  assert.equal(normalized.split(current).length,2,'one exact reviewed rigid decode; unrelated edits must fail');
  return normalized.replace(current,previous);
}
