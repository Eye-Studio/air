// Explicit surface-force kick before contact/density, not an implicit fluid solver.
struct KickParams { dt: f32, count: u32, reserved: vec2u }
@group(0) @binding(0) var<uniform> params: KickParams;
@group(0) @binding(1) var<storage, read> velocities: array<vec4f>;
@group(0) @binding(2) var<storage, read> acceleration: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> energyStatus: array<atomic<u32>,4>;
@group(0) @binding(4) var<storage, read_write> kicked: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> frameStatus: array<atomic<u32>>;
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(3.4028234663852886e38)); }
@compute @workgroup_size(64)
fn kickSurfaceEnergy(@builtin(global_invocation_id) id: vec3u) {
  let count = params.count;
  let capacityValid = count <= 512u && arrayLength(&velocities) >= count &&
    arrayLength(&acceleration) >= count && arrayLength(&kicked) >= count && arrayLength(&frameStatus) >= 4u;
  let accepted = capacityValid && params.dt >= 0.0 && params.dt <= 1.0 && all(params.reserved == vec2u(0u)) &&
    atomicLoad(&energyStatus[0]) == 0u && atomicLoad(&energyStatus[1]) == count &&
    atomicLoad(&energyStatus[2]) == count*count && atomicLoad(&energyStatus[3]) == count;
  if (id.x == 0u && !accepted && arrayLength(&frameStatus) >= 4u) { atomicOr(&frameStatus[0],1u); }
  if (id.x >= count || id.x >= arrayLength(&velocities) || id.x >= arrayLength(&kicked)) { return; }
  let original = velocities[id.x];
  if (!accepted) { kicked[id.x] = original; return; }
  let a = acceleration[id.x];
  if (!finite4(original) || !finite4(a) || a.w != 0.0) {
    atomicOr(&frameStatus[0],1u); kicked[id.x] = original; return;
  }
  if (params.dt == 0.0) { kicked[id.x] = original; return; }
  let result = vec4f(original.xyz + a.xyz*params.dt,original.w);
  if (!finite4(result)) { atomicOr(&frameStatus[0],1u); kicked[id.x] = original; return; }
  kicked[id.x] = result;
}
