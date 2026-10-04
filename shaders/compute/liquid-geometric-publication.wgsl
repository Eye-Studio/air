// Model2 dense field publication from GPU geometric queries + committed pose.
// Bounded prototype: not sparse reconstruction or volume/solid conservation.
struct GeometricPublicationParams {
  dimensions: vec4u, // nx, ny, nz, queryCount
  minIso: vec4f,
  stepInfluence: vec4f,
  volume: vec4f, // per-particle m3, reserved0/1/2
  control: vec4u, // particleCount, sourceKind (0 all-pairs, 1 indexed), reserved0/1
}
@group(0) @binding(0) var<uniform> gp: GeometricPublicationParams;
@group(0) @binding(1) var<storage, read> gpQueries: array<vec4f>;
@group(0) @binding(2) var<storage, read> gpNodes: array<vec4f>;
@group(0) @binding(3) var<storage, read> gpSourceStatus: array<u32>;
@group(0) @binding(4) var<storage, read> gpVessel: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> gpStatus: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> gpPublished: array<vec4f>;
@group(0) @binding(7) var<storage, read> gpFrozen: array<vec4f>;
const GP_MAX: f32 = 3.4028234663852886e38;
fn gpFinite(v: vec4f) -> bool { return all(abs(v) < vec4f(1.0e30)); }
fn gpCoord(origin: f32, step: f32, index: u32) -> f32 {
  let span = clamp(step * f32(index), -GP_MAX, GP_MAX);
  return origin + span;
}
fn gpFail(flag: u32) {
  if (arrayLength(&gpStatus) >= 4u) { atomicOr(&gpStatus[0], flag); }
}
fn gpMetadataOk() -> bool {
  let d = gp.dimensions.xyz;
  let indexed = gp.control.y == 1u;
  let maxNodes = select(4096u, 262144u, indexed);
  if (any(d < vec3u(2u)) || any(d > vec3u(64u)) || d.x*d.y*d.z != gp.dimensions.w
    || gp.dimensions.w > maxNodes || gp.control.x > 8192u
    || (!indexed && gp.dimensions.w * max(gp.control.x, 1u) > 16777216u)
    || gp.control.y > 1u || any(gp.control.zw != vec2u(0u))
    || any(gp.volume.yzw != vec3f(0.0))) { return false; }
  if (!gpFinite(gp.minIso) || !gpFinite(gp.stepInfluence) || !gpFinite(gp.volume)
    || any(abs(gp.minIso.xyz) > vec3f(4096.0)) || any(gp.stepInfluence.xyz <= vec3f(0.0))
    || gp.stepInfluence.w < 1.1754943508222875e-38 || gp.stepInfluence.w > 1.0
    || gp.volume.x <= 0.0) { return false; }
  if (arrayLength(&gpSourceStatus) < 4u || arrayLength(&gpVessel) < 3u
    || arrayLength(&gpStatus) < 4u || arrayLength(&gpQueries) < gp.dimensions.w
    || arrayLength(&gpNodes) < gp.dimensions.w
    || arrayLength(&gpPublished) < 8u+gp.dimensions.w
    || arrayLength(&gpFrozen) < arrayLength(&gpPublished)) { return false; }
  let expectedFirst = select(gp.dimensions.w, gp.control.x, indexed);
  let expectedSecond = select(gp.dimensions.w*gp.control.x, gp.dimensions.w, indexed);
  if (gpSourceStatus[0] != 0u || gpSourceStatus[1] != expectedFirst
    || gpSourceStatus[2] != expectedSecond || gpSourceStatus[3] != 0u) { return false; }
  let p = gpVessel[0]; let q = gpVessel[1]; let clock = gpVessel[2];
  if (!gpFinite(p) || !gpFinite(q) || !gpFinite(clock)
    || any(abs(p.xyz) > vec3f(4096.0)) || p.w != 0.0
    || abs(dot(q,q)-1.0) > 2.0e-5 || clock.x < 0.0
    || abs(clock.y) > max(1.0e-30, clock.x*exp2(-23.0))
    || clock.x+clock.y < 0.0 || abs(clock.x+clock.y) >= 1.0e30
    || any(clock.zw != vec2f(0.0))) { return false; }
  return true;
}
@compute @workgroup_size(64)
fn clearGeometricPublication(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < min(4u, arrayLength(&gpStatus))) { atomicStore(&gpStatus[id.x], 0u); }
}
@compute @workgroup_size(64)
fn validateGeometricPublication(@builtin(global_invocation_id) id: vec3u) {
  if (!gpMetadataOk()) { gpFail(1u); return; }
  let i = id.x;
  if (i >= gp.dimensions.w) { return; }
  let d = gp.dimensions.xyz;
  let xyz = vec3u(i % d.x, (i/d.x)%d.y, i/(d.x*d.y));
  var expected = vec3f(0.0);
  for (var k = 0u; k < 3u; k++) {
    expected[k] = gpCoord(gp.minIso[k], gp.stepInfluence[k], xyz[k]);
    if (abs(expected[k]) > 4096.0 || (xyz[k] > 0u
      && expected[k] <= gpCoord(gp.minIso[k], gp.stepInfluence[k], xyz[k]-1u))) { gpFail(2u); return; }
  }
  if (!gpFinite(gpQueries[i]) || any(gpQueries[i].xyz != expected)
    || !gpFinite(gpNodes[i]) || any(gpNodes[i].yzw != vec3f(0.0))) { gpFail(2u); return; }
  atomicAdd(&gpStatus[1], 1u);
}
@compute @workgroup_size(64)
fn publishGeometricPublication(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let length = arrayLength(&gpPublished);
  if (i >= length || arrayLength(&gpFrozen) < length || arrayLength(&gpStatus) < 4u) { return; }
  // Validation finished in a separate pass; no flags may change during publication.
  if (atomicLoad(&gpStatus[0]) != 0u || atomicLoad(&gpStatus[1]) != gp.dimensions.w) {
    gpPublished[i] = gpFrozen[i]; return;
  }
  if (i == 0u) { gpPublished[i] = vec4f(2.0,1.0,f32(gp.dimensions.x),f32(gp.dimensions.y)); }
  else if (i == 1u) { gpPublished[i] = vec4f(f32(gp.dimensions.z),gp.minIso.w,1.0,0.0); }
  else if (i == 2u) { gpPublished[i] = vec4f(gp.minIso.xyz,gp.stepInfluence.w); }
  else if (i == 3u) { gpPublished[i] = vec4f(gp.stepInfluence.xyz,gp.volume.x); }
  else if (i < 7u) { gpPublished[i] = gpVessel[i-4u]; }
  else if (i == 7u) { gpPublished[i] = vec4f(0.0); }
  else if (i < 8u+gp.dimensions.w) { gpPublished[i] = gpNodes[i-8u]; }
  else { gpPublished[i] = gpFrozen[i]; }
}
