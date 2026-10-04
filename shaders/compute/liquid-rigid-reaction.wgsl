// Bounded GPU rigid reaction from first bodyCount B samples (not floor).
// Linear impulse N*s and angular impulse N*m*s about the frozen vessel center.
// Combined forces are F then B; positions are posed B. Padding .w is unused.
// Five host-separated entries. Sticky root bit1; never clears root; no force clamp.

const LRR_F32_MAX: f32 = 3.4028234663852886e38;
const LRR_LOCAL: f32 = 4096.0;
const LRR_MAX_CAP: u32 = 65536u;

struct LiquidRigidReactionParams {
  control: vec4u, // countF, bodyCount, countB, capacity
  dt: f32,
  frameId: u32,
  reserved0: u32,
  reserved1: u32,
}

@group(0) @binding(0) var<uniform> lrr: LiquidRigidReactionParams;
@group(0) @binding(1) var<storage, read> lrrPositions: array<vec4f>;
@group(0) @binding(2) var<storage, read> lrrForces: array<vec4f>;
@group(0) @binding(3) var<storage, read> lrrVessel: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> lrrWorking: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> lrrPartials: array<vec4f>;
@group(0) @binding(6) var<storage, read> lrrEnergyStatus: array<u32>;
@group(0) @binding(7) var<storage, read_write> lrrRoot: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> lrrFeedback: array<vec4f>;

var<workgroup> lrrLin: array<vec3f, 64>;
var<workgroup> lrrAng: array<vec3f, 64>;
var<workgroup> lrrFail: array<u32, 64>;
var<workgroup> lrrMeta: u32;

fn lrrFinite(x: f32) -> bool { return abs(x) <= LRR_F32_MAX; }
fn lrrFinite3(v: vec3f) -> bool { return all(abs(v) <= vec3f(LRR_F32_MAX)); }
fn lrrLocal3(v: vec3f) -> bool { return lrrFinite3(v) && all(abs(v) <= vec3f(LRR_LOCAL)); }

fn lrrFailRoot() {
  if (arrayLength(&lrrRoot) >= 4u) { atomicOr(&lrrRoot[0], 1u); }
}

fn lrrPartialGroups() -> u32 {
  return max(1u, (lrr.control.y + 63u) / 64u);
}

fn lrrControlOk() -> bool {
  if (lrr.reserved0 != 0u || lrr.reserved1 != 0u) { return false; }
  let countF = lrr.control.x;
  let bodyCount = lrr.control.y;
  let countB = lrr.control.z;
  let capacity = lrr.control.w;
  if (capacity < 1u || capacity > LRR_MAX_CAP) { return false; }
  if (countF > LRR_MAX_CAP || countB > LRR_MAX_CAP || bodyCount > LRR_MAX_CAP) { return false; }
  if (countB > capacity || bodyCount > countB) { return false; }
  let combined = countF + countB;
  if (combined < countF || combined > LRR_MAX_CAP) { return false; }
  let bodyIndex = countF + bodyCount;
  if (bodyIndex < countF) { return false; }
  if (!lrrFinite(lrr.dt) || !(lrr.dt >= 0.0)) { return false; }
  return true;
}

fn lrrReduceLayoutOk() -> bool {
  if (!lrrControlOk()) { return false; }
  let bodyCount = lrr.control.y;
  let groups = lrrPartialGroups();
  if (arrayLength(&lrrRoot) < 4u) { return false; }
  if (arrayLength(&lrrEnergyStatus) < 4u) { return false; }
  if (arrayLength(&lrrVessel) < 3u) { return false; }
  if (arrayLength(&lrrPartials) < groups * 2u) { return false; }
  if (bodyCount > 0u && arrayLength(&lrrPositions) < bodyCount) { return false; }
  let needForces = lrr.control.x + bodyCount;
  if (needForces > 0u && arrayLength(&lrrForces) < needForces) { return false; }
  if (!lrrLocal3(lrrVessel[0].xyz)) { return false; }
  return true;
}

struct LrrImpulse {
  lin: vec3f,
  ang: vec3f,
}

fn lrrAdd3(a: vec3f, b: vec3f, fail: ptr<function, u32>) -> vec3f {
  let s = a + b;
  if (!lrrFinite3(s)) {
    *fail = 1u;
    return vec3f(0.0);
  }
  return s;
}

fn lrrSample(i: u32, fail: ptr<function, u32>) -> LrrImpulse {
  let zero = LrrImpulse(vec3f(0.0), vec3f(0.0));
  if (i >= arrayLength(&lrrPositions)) { *fail = 1u; return zero; }
  let forceIndex = lrr.control.x + i;
  if (forceIndex < lrr.control.x || forceIndex >= arrayLength(&lrrForces)) { *fail = 1u; return zero; }
  let p = lrrPositions[i].xyz;
  let f = lrrForces[forceIndex].xyz;
  if (!lrrLocal3(p) || !lrrFinite3(f)) { *fail = 1u; return zero; }
  let c = lrrVessel[0].xyz;
  if (!lrrLocal3(c)) { *fail = 1u; return zero; }
  if (lrr.dt == 0.0) { return zero; }
  let lin = f * lrr.dt;
  if (!lrrFinite3(lin)) { *fail = 1u; return zero; }
  // Every substep uses the same solver origin; moving vessel origins cannot
  // be combined into a recoverable frame moment.
  let r = p;
  if (!lrrFinite3(r)) { *fail = 1u; return zero; }
  let ang = cross(r, lin);
  if (!lrrFinite3(ang)) { *fail = 1u; return zero; }
  return LrrImpulse(lin, ang);
}

@compute @workgroup_size(64)
fn clearRigidReaction(@builtin(local_invocation_id) local: vec3u) {
  if (local.x != 0u) { return; }
  if (arrayLength(&lrrWorking) < 2u) { return; }
  lrrWorking[0] = vec4f(0.0);
  lrrWorking[1] = vec4f(0.0);
}

@compute @workgroup_size(64)
fn reduceRigidReactionPartials(@builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) local: vec3u) {
  let lane = local.x;
  let gid = group.x;
  let groups = lrrPartialGroups();
  if (gid >= groups) { return; }
  if (lane == 0u) {
    var ok = lrrReduceLayoutOk();
    if (ok) { ok = lrrEnergyStatus[0] == 0u; }
    lrrMeta = select(0u, 1u, ok);
  }
  workgroupBarrier();
  var fail = select(1u, 0u, lrrMeta == 1u);
  var lin = vec3f(0.0);
  var ang = vec3f(0.0);
  let i = gid * 64u + lane;
  if (fail == 0u && i < lrr.control.y) {
    let sample = lrrSample(i, &fail);
    lin = sample.lin;
    ang = sample.ang;
  }
  lrrLin[lane] = lin;
  lrrAng[lane] = ang;
  lrrFail[lane] = fail;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride /= 2u) {
    if (lane < stride) {
      var slotFail = lrrFail[lane] | lrrFail[lane + stride];
      lrrLin[lane] = lrrAdd3(lrrLin[lane], lrrLin[lane + stride], &slotFail);
      lrrAng[lane] = lrrAdd3(lrrAng[lane], lrrAng[lane + stride], &slotFail);
      lrrFail[lane] = slotFail;
    }
    workgroupBarrier();
  }
  if (lane == 0u) {
    let base = gid * 2u;
    if (base + 1u >= arrayLength(&lrrPartials)) { lrrFailRoot(); return; }
    if (lrrFail[0] != 0u) {
      lrrFailRoot();
      lrrPartials[base] = vec4f(0.0);
      lrrPartials[base + 1u] = vec4f(0.0);
    } else {
      lrrPartials[base] = vec4f(lrrLin[0], 0.0);
      lrrPartials[base + 1u] = vec4f(lrrAng[0], 0.0);
    }
  }
}

@compute @workgroup_size(64)
fn accumulateRigidReaction(@builtin(local_invocation_id) local: vec3u) {
  if (local.x != 0u) { return; }
  if (arrayLength(&lrrRoot) < 4u) { return; }
  if (arrayLength(&lrrWorking) < 2u) { lrrFailRoot(); return; }
  if (!lrrControlOk() || arrayLength(&lrrEnergyStatus) < 4u) { lrrFailRoot(); return; }
  let groups = lrrPartialGroups();
  if (arrayLength(&lrrPartials) < groups * 2u) { lrrFailRoot(); return; }
  if (lrrEnergyStatus[0] != 0u) { lrrFailRoot(); return; }
  if (atomicLoad(&lrrRoot[0]) != 0u) { return; }
  var fail = 0u;
  var lin = lrrWorking[0].xyz;
  var ang = lrrWorking[1].xyz;
  if (!lrrFinite3(lin) || !lrrFinite3(ang) || lrrWorking[0].w != 0.0 || lrrWorking[1].w != 0.0) {
    lrrFailRoot(); return;
  }
  for (var g = 0u; g < groups; g++) {
    let base = g * 2u;
    lin = lrrAdd3(lin, lrrPartials[base].xyz, &fail);
    ang = lrrAdd3(ang, lrrPartials[base + 1u].xyz, &fail);
    if (fail != 0u) { break; }
  }
  if (fail != 0u) {
    lrrFailRoot();
    lrrWorking[0] = vec4f(0.0);
    lrrWorking[1] = vec4f(0.0);
    return;
  }
  lrrWorking[0] = vec4f(lin, 0.0);
  lrrWorking[1] = vec4f(ang, 0.0);
}

@compute @workgroup_size(64)
fn validateRigidReaction(@builtin(local_invocation_id) local: vec3u) {
  if (local.x != 0u) { return; }
  if (arrayLength(&lrrRoot) < 4u) { return; }
  if (arrayLength(&lrrWorking) < 2u) { lrrFailRoot(); return; }
  let lin = lrrWorking[0];
  let ang = lrrWorking[1];
  if (!lrrFinite3(lin.xyz) || !lrrFinite3(ang.xyz) || lin.w != 0.0 || ang.w != 0.0) {
    lrrFailRoot();
  }
}

@compute @workgroup_size(64)
fn publishRigidReaction(@builtin(local_invocation_id) local: vec3u) {
  if (local.x != 0u) { return; }
  if (arrayLength(&lrrFeedback) < 3u) { return; }
  var accepted = 0u;
  var lin = vec3f(0.0);
  var ang = vec3f(0.0);
  let frameOk = lrr.reserved0 == 0u && lrr.reserved1 == 0u && lrr.frameId != 0u;
  if (frameOk && arrayLength(&lrrRoot) >= 4u && arrayLength(&lrrWorking) >= 2u
    && atomicLoad(&lrrRoot[0]) == 0u) {
    accepted = 1u;
    lin = lrrWorking[0].xyz;
    ang = lrrWorking[1].xyz;
  }
  lrrFeedback[0] = vec4f(lin, 0.0);
  lrrFeedback[1] = vec4f(ang, 0.0);
  lrrFeedback[2] = bitcast<vec4f>(vec4u(lrr.frameId, accepted, 1u, 0u));
}
