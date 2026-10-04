// Exact integer reduction of conservative cell volume bounds (cubic meters).
// Quantum is m^3 per unit: a positive normal power-of-two, so value/quantum is an
// exponent subtract (no rounding) when the quotient stays a finite normal or zero.
// Outward units [floor(lo/q), ceil(hi/q)] enclose the f32 interval; sums are u64.

const LVR_F32_MAX: f32 = 3.4028234663852886e38;
const LVR_U32_SPAN: f32 = 4294967296.0; // 2^32; reject before u32 cast
const LVR_MAX_CELLS: u32 = 250047u;     // 63^3
const LVR_MAX_WORK: f32 = 32768.0;
const LVR_FLAG_METADATA: u32 = 1u;
const LVR_FLAG_BAD: u32 = 2u;

// ABI 32B: control = (cellCount, phase 0|1, ceil(cellCount/64), 0)
struct LiquidVolumeReduceParams {
  control: vec4u,
  metric: vec4f, // (quantum, 0, 0, 0)
}

@group(0) @binding(0) var<uniform> lvr: LiquidVolumeReduceParams;
@group(0) @binding(1) var<storage, read> lvrCells: array<vec4f>; // lower, upper, work, error
@group(0) @binding(2) var<storage, read_write> lvrPartials: array<vec4u>; // loLo, loHi, hiLo, hiHi
@group(0) @binding(3) var<storage, read_write> lvrGlobal: array<atomic<u32>>; // 8 words

var<workgroup> lvrLayoutValid: u32;
var<workgroup> lvrMetaValid: u32;
var<workgroup> lvrLoLo: array<u32, 64>;
var<workgroup> lvrLoHi: array<u32, 64>;
var<workgroup> lvrHiLo: array<u32, 64>;
var<workgroup> lvrHiHi: array<u32, 64>;
var<workgroup> lvrOvf: array<u32, 64>;
var<workgroup> lvrAcc: array<u32, 64>;
var<workgroup> lvrErr: array<u32, 64>;

fn lvrFinite(x: f32) -> bool { return abs(x) <= LVR_F32_MAX; }
fn lvrZeroBits(x: f32) -> bool { return (bitcast<u32>(x) & 0x7fffffffu) == 0u; }

fn lvrNormalOrZero(x: f32) -> bool {
  let mag = bitcast<u32>(x) & 0x7fffffffu;
  return mag == 0u || (mag >= 0x00800000u && mag <= 0x7f7fffffu);
}

fn lvrIsNormal(x: f32) -> bool {
  let mag = bitcast<u32>(x) & 0x7fffffffu;
  return mag >= 0x00800000u && mag <= 0x7f7fffffu;
}

// Sign 0, mantissa 0, exponent 1..254.
fn lvrPositiveNormalPow2(x: f32) -> bool {
  let bits = bitcast<u32>(x);
  return (bits & 0x807fffffu) == 0u && bits != 0u && (bits & 0x7f800000u) != 0x7f800000u;
}

fn lvrLayoutOk() -> bool {
  if (arrayLength(&lvrGlobal) < 8u) { return false; }
  if (lvr.control.w != 0u) { return false; }
  if (!lvrZeroBits(lvr.metric.y) || !lvrZeroBits(lvr.metric.z) || !lvrZeroBits(lvr.metric.w)) { return false; }
  let cellCount = lvr.control.x;
  let phase = lvr.control.y;
  let partialCount = lvr.control.z;
  if (cellCount < 1u || cellCount > LVR_MAX_CELLS) { return false; }
  if (phase > 1u) { return false; }
  if (partialCount != (cellCount + 63u) / 64u) { return false; }
  if (arrayLength(&lvrPartials) < partialCount) { return false; }
  if (arrayLength(&lvrCells) < cellCount) { return false; }
  return true;
}

fn lvrMetadataOk() -> bool {
  return lvrLayoutOk() && lvrPositiveNormalPow2(lvr.metric.x);
}

// Exact u64 add of (lo,hi) pairs; z=1 on wrap.
fn lvrAdd64(a: vec2u, b: vec2u) -> vec3u {
  let lo = a.x + b.x;
  let carry = select(0u, 1u, lo < a.x);
  let hi0 = a.y + b.y;
  let o0 = select(0u, 1u, hi0 < a.y);
  let hi = hi0 + carry;
  let o1 = select(0u, 1u, hi < hi0);
  return vec3u(lo, hi, o0 | o1);
}

// Scale by 1/quantum. Zero is allowed; overflow, subnormal, inexact, or >=2^32 reject.
fn lvrScale(x: f32) -> vec2f {
  if (x == 0.0) { return vec2f(0.0, 0.0); }
  let s = x / lvr.metric.x;
  if (!lvrFinite(s) || !(s < LVR_U32_SPAN) || !lvrIsNormal(s) || s * lvr.metric.x != x) {
    return vec2f(0.0, 1.0);
  }
  return vec2f(s, 0.0);
}

// Outward u32 units. z=1 rejects (flag 2). Ceil may reach 2^32: reject before cast.
fn lvrQuantize(lo: f32, hi: f32, work: f32, err: f32) -> vec3u {
  if (!lvrZeroBits(err)) { return vec3u(0u, 0u, 1u); }
  if (!lvrFinite(lo) || !lvrFinite(hi) || !lvrNormalOrZero(lo) || !lvrNormalOrZero(hi)) {
    return vec3u(0u, 0u, 1u);
  }
  if (!(lo >= 0.0) || !(hi >= lo)) { return vec3u(0u, 0u, 1u); }
  if (!lvrFinite(work) || !lvrNormalOrZero(work) || !(work >= 0.0) || work > LVR_MAX_WORK
    || floor(work) != work) {
    return vec3u(0u, 0u, 1u);
  }
  let sLo = lvrScale(lo);
  let sHi = lvrScale(hi);
  if (sLo.y != 0.0 || sHi.y != 0.0) { return vec3u(0u, 0u, 1u); }
  let hiUnits = ceil(sHi.x);
  if (!(hiUnits < LVR_U32_SPAN)) { return vec3u(0u, 0u, 1u); }
  return vec3u(u32(floor(sLo.x)), u32(hiUnits), 0u);
}

fn lvrReduceShared(lane: u32) {
  for (var stride = 32u; stride > 0u; stride /= 2u) {
    if (lane < stride) {
      let lo = lvrAdd64(vec2u(lvrLoLo[lane], lvrLoHi[lane]),
        vec2u(lvrLoLo[lane + stride], lvrLoHi[lane + stride]));
      let hi = lvrAdd64(vec2u(lvrHiLo[lane], lvrHiHi[lane]),
        vec2u(lvrHiLo[lane + stride], lvrHiHi[lane + stride]));
      lvrLoLo[lane] = lo.x;
      lvrLoHi[lane] = lo.y;
      lvrHiLo[lane] = hi.x;
      lvrHiHi[lane] = hi.y;
      lvrOvf[lane] = lvrOvf[lane] | lvrOvf[lane + stride] | lo.z | hi.z;
      lvrAcc[lane] += lvrAcc[lane + stride];
      lvrErr[lane] |= lvrErr[lane + stride];
    }
    workgroupBarrier();
  }
}

@compute @workgroup_size(64)
fn reduceLiquidVolume(@builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) local: vec3u) {
  let lane = local.x;
  let gid = group.x;
  // Only uniform inputs guard barriers. Group zero still reports bad layouts.
  if (gid > 0u && (lvr.control.y != 0u || gid >= lvr.control.z)) { return; }
  if (lane == 0u) {
    lvrLayoutValid = select(0u, 1u, lvrLayoutOk());
    lvrMetaValid = select(0u, 1u, lvrMetadataOk());
  }
  workgroupBarrier();
  let validLayout = lvrLayoutValid == 1u;
  let validMetadata = lvrMetaValid == 1u;
  let phase = lvr.control.y;
  let cellCount = lvr.control.x;
  let partialCount = lvr.control.z;

  let phase0 = validLayout && phase == 0u;
  let phase1 = validLayout && phase == 1u && gid == 0u;

  var lo = vec2u(0u);
  var hi = vec2u(0u);
  var ovf = 0u;
  var acc = 0u;
  var err = 0u;

  if (phase0) {
    let cell = gid * 64u + lane;
    if (cell < cellCount) {
      let rec = lvrCells[cell];
      if (validMetadata) {
        let q = lvrQuantize(rec.x, rec.y, rec.z, rec.w);
        if (q.z == 0u) {
          lo = vec2u(q.x, 0u);
          hi = vec2u(q.y, 0u);
          acc = 1u;
        } else {
          err = LVR_FLAG_BAD;
        }
      }
    }
  } else if (phase1 && validMetadata) {
    // Host phase0→phase1 order is trusted; shape is the only GPU origin check.
    for (var i = lane; i < partialCount; i += 64u) {
      let p = lvrPartials[i];
      let addLo = lvrAdd64(lo, vec2u(p.x, p.y));
      let addHi = lvrAdd64(hi, vec2u(p.z, p.w));
      lo = addLo.xy;
      hi = addHi.xy;
      ovf |= addLo.z | addHi.z;
    }
  }

  lvrLoLo[lane] = lo.x;
  lvrLoHi[lane] = lo.y;
  lvrHiLo[lane] = hi.x;
  lvrHiHi[lane] = hi.y;
  lvrOvf[lane] = ovf;
  lvrAcc[lane] = acc;
  lvrErr[lane] = err;
  workgroupBarrier();
  lvrReduceShared(lane);

  if (lane == 0u && arrayLength(&lvrGlobal) >= 8u) {
    if (phase0) {
      lvrPartials[gid] = vec4u(lvrLoLo[0], lvrLoHi[0], lvrHiLo[0], lvrHiHi[0]);
      if (!validMetadata) {
        atomicOr(&lvrGlobal[0], LVR_FLAG_METADATA);
      } else {
        if (lvrErr[0] != 0u || lvrOvf[0] != 0u) { atomicOr(&lvrGlobal[0], LVR_FLAG_BAD); }
        if (lvrAcc[0] != 0u) { atomicAdd(&lvrGlobal[1], lvrAcc[0]); }
      }
    } else if (phase1) {
      if (!validMetadata) {
        atomicOr(&lvrGlobal[0], LVR_FLAG_METADATA);
      } else {
        if (lvrOvf[0] != 0u) { atomicOr(&lvrGlobal[0], LVR_FLAG_BAD); }
        let flags = atomicLoad(&lvrGlobal[0]);
        let accepted = atomicLoad(&lvrGlobal[1]);
        if (flags == 0u && accepted == cellCount && lvrErr[0] == 0u && lvrOvf[0] == 0u) {
          atomicStore(&lvrGlobal[4], lvrLoLo[0]);
          atomicStore(&lvrGlobal[5], lvrLoHi[0]);
          atomicStore(&lvrGlobal[6], lvrHiLo[0]);
          atomicStore(&lvrGlobal[7], lvrHiHi[0]);
          atomicStore(&lvrGlobal[2], 1u);
        }
      }
    } else {
      atomicOr(&lvrGlobal[0], LVR_FLAG_METADATA);
    }
  }
}
