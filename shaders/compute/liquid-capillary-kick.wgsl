// Explicit capillary kick after surface-energy publish. Not an implicit solver.
// Host owns schedule: energy clear/density/force/publish, then this pass.
// kick16: count, capacity, dt, reserved. Energy status is read-only here.
struct KickParams { count: u32, capacity: u32, dt: f32, reserved: u32 }
@group(0) @binding(0) var<uniform> params: KickParams;
@group(0) @binding(1) var<storage, read> velocities: array<vec4f>;
@group(0) @binding(2) var<storage, read> acceleration: array<vec4f>;
@group(0) @binding(3) var<storage, read> energyStatus: array<u32>;
@group(0) @binding(4) var<storage, read_write> kicked: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> frameStatus: array<atomic<u32>>;
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(3.4028234663852886e38)); }
fn rejectKick(i: u32) {
  if (arrayLength(&frameStatus) >= 4u) { atomicOr(&frameStatus[0], 1u); }
  if (i < params.count && i < arrayLength(&velocities) && i < arrayLength(&kicked)) {
    kicked[i] = velocities[i];
  }
}
@compute @workgroup_size(64)
fn kickSurfaceEnergy(@builtin(global_invocation_id) id: vec3u) {
  let count = params.count;
  let capacity = params.capacity;
  // Direct entrypoint branches avoid a browser compiler's combined-guard miscompile.
  // Every original size, range and completed-work predicate remains mandatory.
  if (count > capacity) { rejectKick(id.x); return; }
  if (capacity < 1u) { rejectKick(id.x); return; }
  if (capacity > 512u) { rejectKick(id.x); return; }
  if (params.reserved != 0u) { rejectKick(id.x); return; }
  if (!(params.dt >= 0.0)) { rejectKick(id.x); return; }
  if (!(params.dt <= 1.0)) { rejectKick(id.x); return; }
  if (arrayLength(&velocities) < count) { rejectKick(id.x); return; }
  if (arrayLength(&acceleration) < capacity) { rejectKick(id.x); return; }
  if (arrayLength(&kicked) < capacity) { rejectKick(id.x); return; }
  if (arrayLength(&energyStatus) < 4u) { rejectKick(id.x); return; }
  if (arrayLength(&frameStatus) < 4u) { rejectKick(id.x); return; }
  if (energyStatus[0] != 0u) { rejectKick(id.x); return; }
  if (energyStatus[1] != count) { rejectKick(id.x); return; }
  if (energyStatus[2] != count * count) { rejectKick(id.x); return; }
  if (energyStatus[3] != count) { rejectKick(id.x); return; }
  if (id.x >= count || id.x >= arrayLength(&velocities) || id.x >= arrayLength(&kicked)) {
    return;
  }
  let original = velocities[id.x];
  let a = acceleration[id.x];
  if (!finite4(original) || !finite4(a) || a.w != 0.0) {
    atomicOr(&frameStatus[0], 1u); kicked[id.x] = original; return;
  }
  // dt==0 copies the original vec4 bit-exactly; never rewrite .w from dt.
  if (params.dt == 0.0) { kicked[id.x] = original; return; }
  let result = vec4f(original.xyz + a.xyz * params.dt, original.w);
  if (!finite4(result)) { atomicOr(&frameStatus[0], 1u); kicked[id.x] = original; return; }
  kicked[id.x] = result;
}
