// Shared WGSL reduction of per-particle physical contact J/K to a 48B impulse.
// Records are already mass-scaled fixed-origin impulses (no mass/dt, no cross).
// Sticky root bit0; never clears root; publish cannot introduce a new failure.

const LCI_F32_MAX: f32 = 3.4028234663852886e38;
const LCI_MAX_CAP: u32 = 8192u;

// control = (count, capacity, frameId, reserved0); count<=capacity<=8192; frameId>0; reserved0==0
struct LiquidContactImpulseParams {
  control: vec4u,
}

@group(0) @binding(0) var<uniform> lci: LiquidContactImpulseParams;
@group(0) @binding(1) var<storage, read> contactRecords: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> contactPartials: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> contactWorking: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> contactRoot: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> contactFeedback: array<vec4f>;

var<workgroup> lciJ: array<vec3f, 64>;
var<workgroup> lciK: array<vec3f, 64>;
var<workgroup> lciFail: array<u32, 64>;
var<workgroup> lciMeta: u32;

fn lciFinite(x: f32) -> bool { return abs(x) <= LCI_F32_MAX; }
fn lciFinite3(v: vec3f) -> bool { return all(abs(v) <= vec3f(LCI_F32_MAX)); }

fn lciFailRoot() {
  if (arrayLength(&contactRoot) >= 4u) { atomicOr(&contactRoot[0], 1u); }
}

fn lciPartialGroups() -> u32 {
  return max(1u, (lci.control.x + 63u) / 64u);
}

fn lciControlOk() -> bool {
  let count = lci.control.x;
  let capacity = lci.control.y;
  let frameId = lci.control.z;
  let reserved0 = lci.control.w;
  if (reserved0 != 0u) { return false; }
  if (frameId == 0u) { return false; }
  if (capacity < 1u || capacity > LCI_MAX_CAP) { return false; }
  if (count > capacity) { return false; }
  return true;
}

fn lciReduceLayoutOk() -> bool {
  if (!lciControlOk()) { return false; }
  if (arrayLength(&contactRoot) < 4u) { return false; }
  if (arrayLength(&contactWorking) < 2u || arrayLength(&contactFeedback) < 3u) { return false; }
  let count = lci.control.x;
  let groups = lciPartialGroups();
  if (arrayLength(&contactPartials) < groups * 2u) { return false; }
  let need = count * 2u;
  if (need < count) { return false; }
  if (count > 0u && arrayLength(&contactRecords) < need) { return false; }
  return true;
}

fn lciAdd3(a: vec3f, b: vec3f, fail: ptr<function, u32>) -> vec3f {
  let s = a + b;
  if (!lciFinite3(s)) {
    *fail = 1u;
    return vec3f(0.0);
  }
  return s;
}

fn lciRecordOk(rec: vec4f) -> bool {
  return lciFinite3(rec.xyz) && rec.w == 0.0;
}

@compute @workgroup_size(64)
fn reduceContactPartials(@builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) local: vec3u) {
  let lane = local.x;
  let gid = group.x;
  // Group count is uniform control: max(1, ceil(count/64)). Early-out whole groups
  // before barriers so every participating lane hits the same barrier set.
  let groups = lciPartialGroups();
  if (gid >= groups) { return; }
  if (lane == 0u) {
    lciMeta = select(0u, 1u, lciReduceLayoutOk());
  }
  workgroupBarrier();
  var fail = select(1u, 0u, lciMeta == 1u);
  var j = vec3f(0.0);
  var k = vec3f(0.0);
  let i = gid * 64u + lane;
  if (fail == 0u && i < lci.control.x) {
    let base = i * 2u;
    if (base + 1u >= arrayLength(&contactRecords)) {
      fail = 1u;
    } else {
      let recJ = contactRecords[base];
      let recK = contactRecords[base + 1u];
      if (!lciRecordOk(recJ) || !lciRecordOk(recK)) {
        fail = 1u;
      } else {
        j = recJ.xyz;
        k = recK.xyz;
      }
    }
  }
  lciJ[lane] = j;
  lciK[lane] = k;
  lciFail[lane] = fail;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride /= 2u) {
    if (lane < stride) {
      var slotFail = lciFail[lane] | lciFail[lane + stride];
      lciJ[lane] = lciAdd3(lciJ[lane], lciJ[lane + stride], &slotFail);
      lciK[lane] = lciAdd3(lciK[lane], lciK[lane + stride], &slotFail);
      lciFail[lane] = slotFail;
    }
    workgroupBarrier();
  }
  if (lane == 0u) {
    let base = gid * 2u;
    if (base + 1u >= arrayLength(&contactPartials)) { lciFailRoot(); return; }
    if (lciFail[0] != 0u) {
      lciFailRoot();
      contactPartials[base] = vec4f(0.0);
      contactPartials[base + 1u] = vec4f(0.0);
    } else {
      contactPartials[base] = vec4f(lciJ[0], 0.0);
      contactPartials[base + 1u] = vec4f(lciK[0], 0.0);
    }
  }
}

@compute @workgroup_size(64)
fn sumContactImpulse(@builtin(local_invocation_id) local: vec3u) {
  if (local.x != 0u) { return; }
  if (arrayLength(&contactRoot) < 4u) { return; }
  if (arrayLength(&contactWorking) < 2u) { lciFailRoot(); return; }
  // Root already failed: emit safe zeros; never clear the sticky bit.
  if (atomicLoad(&contactRoot[0]) != 0u) {
    contactWorking[0] = vec4f(0.0);
    contactWorking[1] = vec4f(0.0);
    return;
  }
  if (!lciReduceLayoutOk()) {
    lciFailRoot();
    contactWorking[0] = vec4f(0.0);
    contactWorking[1] = vec4f(0.0);
    return;
  }
  let groups = lciPartialGroups();
  if (arrayLength(&contactPartials) < groups * 2u) {
    lciFailRoot();
    contactWorking[0] = vec4f(0.0);
    contactWorking[1] = vec4f(0.0);
    return;
  }
  var fail = 0u;
  var j = vec3f(0.0);
  var k = vec3f(0.0);
  for (var g = 0u; g < groups; g++) {
    let base = g * 2u;
    let partialJ = contactPartials[base];
    let partialK = contactPartials[base + 1u];
    if (!lciRecordOk(partialJ) || !lciRecordOk(partialK)) {
      fail = 1u;
      break;
    }
    j = lciAdd3(j, partialJ.xyz, &fail);
    k = lciAdd3(k, partialK.xyz, &fail);
    if (fail != 0u) { break; }
  }
  if (fail != 0u) {
    lciFailRoot();
    contactWorking[0] = vec4f(0.0);
    contactWorking[1] = vec4f(0.0);
    return;
  }
  contactWorking[0] = vec4f(j, 0.0);
  contactWorking[1] = vec4f(k, 0.0);
}

@compute @workgroup_size(64)
fn publishContactImpulse(@builtin(local_invocation_id) local: vec3u) {
  // Host: after root validation/publication only. Never writes root.
  if (local.x != 0u) { return; }
  if (arrayLength(&contactFeedback) < 3u) { return; }
  var accepted = 0u;
  var j = vec3f(0.0);
  var k = vec3f(0.0);
  let frameId = lci.control.z;
  let frameOk = lci.control.w == 0u && frameId != 0u;
  if (frameOk && arrayLength(&contactRoot) >= 4u && arrayLength(&contactWorking) >= 2u
    && atomicLoad(&contactRoot[0]) == 0u) {
    let workJ = contactWorking[0];
    let workK = contactWorking[1];
    // Reject malformed working without sticky failure: publish cannot invent root fails.
    if (lciRecordOk(workJ) && lciRecordOk(workK)) {
      accepted = 1u;
      j = workJ.xyz;
      k = workK.xyz;
    }
  }
  contactFeedback[0] = vec4f(j, 0.0);
  contactFeedback[1] = vec4f(k, 0.0);
  contactFeedback[2] = bitcast<vec4f>(vec4u(frameId, accepted, 1u, 0u));
}
