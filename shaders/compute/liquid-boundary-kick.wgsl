// Explicit force-N kick after indexed boundary energy publish. Not a solver.
// Energy WGSL classifies fluid/solid by index (first countF, rest countB);
// positions.w is padding, NEVER mass. Uniform fluid mass must match pressure.
// Solids and inactive tails copy velocity; solid forces remain available for reaction.
// Forces stay N for later reaction. CSR status[2] is offsets[n], never n*n.
// kick32: control(countF,countB,capacity,maxEdges), time(dt,mass kg,0,0).
struct KickParams { control: vec4u, time: vec4f }
@group(0) @binding(0) var<uniform> params: KickParams;
@group(0) @binding(1) var<storage, read> positions: array<vec4f>;
@group(0) @binding(2) var<storage, read> velocities: array<vec4f>;
@group(0) @binding(3) var<storage, read> forces: array<vec4f>;
@group(0) @binding(4) var<storage, read> energyStatus: array<u32>;
@group(0) @binding(5) var<storage, read> offsets: array<u32>;
@group(0) @binding(6) var<storage, read_write> kicked: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> frameStatus: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> candidate: array<vec4f>;
fn finite(x: f32) -> bool { return abs(x) <= 3.4028234663852886e38; }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(3.4028234663852886e38)); }
fn rejectKick(i: u32) {
  if (arrayLength(&frameStatus) >= 4u) { atomicOr(&frameStatus[0], 1u); }
  if (i < params.control.z && i < arrayLength(&velocities) && i < arrayLength(&candidate)) {
    candidate[i] = velocities[i];
  }
}
@compute @workgroup_size(64)
fn kickBoundaryForce(@builtin(global_invocation_id) id: vec3u) {
  let countF = params.control.x;
  let countB = params.control.y;
  let capacity = params.control.z;
  // Direct entrypoint branches avoid a browser compiler's combined-guard miscompile.
  if (params.control.w == 0u || params.control.w > 16000000u) { rejectKick(id.x); return; }
  if (!finite(params.time.y) || params.time.y < 1.1754943508222875e-38) { rejectKick(id.x); return; }
  if ((bitcast<u32>(params.time.y) & 0x7f800000u) == 0u) { rejectKick(id.x); return; }
  if (params.time.z != 0.0) { rejectKick(id.x); return; }
  if (params.time.w != 0.0) { rejectKick(id.x); return; }
  if (capacity < 1u) { rejectKick(id.x); return; }
  if (capacity > 65536u) { rejectKick(id.x); return; }
  if (countF > 65536u) { rejectKick(id.x); return; }
  if (countB > 65536u) { rejectKick(id.x); return; }
  if (countF > capacity) { rejectKick(id.x); return; }
  if (countB > capacity) { rejectKick(id.x); return; }
  let n = countF + countB;
  if (n > capacity) { rejectKick(id.x); return; }
  if (n < countF) { rejectKick(id.x); return; }
  if (!(params.time.x >= 0.0)) { rejectKick(id.x); return; }
  if (!(params.time.x <= 1.0)) { rejectKick(id.x); return; }
  if (arrayLength(&positions) < n) { rejectKick(id.x); return; }
  if (arrayLength(&velocities) < n) { rejectKick(id.x); return; }
  if (arrayLength(&forces) < n) { rejectKick(id.x); return; }
  if (arrayLength(&kicked) < capacity) { rejectKick(id.x); return; }
  if (arrayLength(&candidate) < capacity) { rejectKick(id.x); return; }
  if (arrayLength(&velocities) < capacity) { rejectKick(id.x); return; }
  if (arrayLength(&energyStatus) < 4u) { rejectKick(id.x); return; }
  if (arrayLength(&frameStatus) < 4u) { rejectKick(id.x); return; }
  if (arrayLength(&offsets) != n + 1u) { rejectKick(id.x); return; }
  if (offsets[0] != 0u) { rejectKick(id.x); return; }
  if (offsets[n] > params.control.w || offsets[n] < n) { rejectKick(id.x); return; }
  if (energyStatus[0] != 0u) { rejectKick(id.x); return; }
  if (energyStatus[1] != n) { rejectKick(id.x); return; }
  if (energyStatus[2] != offsets[n]) { rejectKick(id.x); return; }
  if (energyStatus[3] != n) { rejectKick(id.x); return; }
  if (id.x >= capacity || id.x >= arrayLength(&velocities) || id.x >= arrayLength(&kicked)) {
    return;
  }
  let original = velocities[id.x];
  if (id.x >= countF) { candidate[id.x] = original; return; }
  if (id.x >= arrayLength(&positions) || id.x >= arrayLength(&forces)) {
    rejectKick(id.x); return;
  }
  let position = positions[id.x];
  let force = forces[id.x];
  let mass = params.time.y;
  if (!finite4(original) || !finite4(position) || !finite4(force) || force.w != 0.0) {
    rejectKick(id.x); return;
  }
  if (params.time.x == 0.0) { candidate[id.x] = original; return; }
  var delta = force.xyz / mass;
  for (var axis = 0u; axis < 3u; axis++) {
    // dt/mass is finite for dt<=1 and normal positive mass. Use it only when
    // the intermediate acceleration overflows, not for ordinary tiny dt/mass.
    if (!finite(delta[axis])) { delta[axis] = force[axis] * (params.time.x / mass); }
    else { delta[axis] *= params.time.x; }
  }
  let result = vec4f(original.xyz + delta, original.w);
  if (!finite4(result)) { rejectKick(id.x); return; }
  candidate[id.x] = result;
}

// Separate dispatch observes every lane's sticky failure; no partial publication.
@compute @workgroup_size(64)
fn publishBoundaryKick(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.control.z || i >= arrayLength(&velocities) || i >= arrayLength(&kicked)) { return; }
  if (arrayLength(&frameStatus) < 4u || i >= arrayLength(&candidate)) { kicked[i] = velocities[i]; return; }
  if (atomicLoad(&frameStatus[0]) != 0u) { kicked[i] = velocities[i]; return; }
  kicked[i] = candidate[i];
}
