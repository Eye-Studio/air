// Opt-in glass floor-film solver deposit / slot retirement.
// Reuses committed floor-contact evidence; does not invent proximity film.
// Mark a slot inactive only after its authored volume is written into the
// bounded accepted deposit staging buffer. Capacity failure leaves the particle live.
// No gameplay readback. Canonical motion ABI (bindings 0..7) is unchanged.

const DEPOSIT_F32_MAX: f32 = 3.4028234663852886e38;
const DEPOSIT_LOCAL_ABS: f32 = 4096.0;
const DEPOSIT_MAX_PARTICLES: u32 = 8192u;
const DEPOSIT_MIN_VOLUME: f32 = 1.0e-18;
const DEPOSIT_MAX_VOLUME: f32 = 0.5;
const DEPOSIT_STATUS_FAIL: u32 = 0u;
const DEPOSIT_STATUS_COUNT: u32 = 1u;
const DEPOSIT_STATUS_CAPACITY: u32 = 2u;
const DEPOSIT_STATUS_VOLUME_WORDS: u32 = 3u; // bitcast accepted volume sum (diagnostic)

struct FloorFilmDepositParams {
  // count, maxDeposits, revision, flags (bit0=enable, bit1=clear counters)
  control: vec4u,
  // authored particle volume m^3 (not visual radius), floorY, unused
  volume: vec4f,
}

@group(0) @binding(0) var<uniform> depositParams: FloorFilmDepositParams;
@group(0) @binding(1) var<storage, read_write> depositPositions: array<vec4f>;
@group(0) @binding(2) var<storage, read> depositFloorContactBits: array<u32>;
@group(0) @binding(3) var<storage, read> depositRequestBits: array<u32>;
@group(0) @binding(4) var<storage, read_write> depositSlotInactive: array<u32>;
@group(0) @binding(5) var<storage, read_write> depositStaging: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> depositStatus: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read> depositStepStatus: array<atomic<u32>>;

fn deposit_finite(x: f32) -> bool { return abs(x) <= DEPOSIT_F32_MAX; }
fn deposit_finite3(v: vec3f) -> bool {
  return deposit_finite(v.x) && deposit_finite(v.y) && deposit_finite(v.z);
}

fn deposit_enabled() -> bool {
  return (depositParams.control.w & 1u) != 0u;
}

fn deposit_clear_counters() -> bool {
  return (depositParams.control.w & 2u) != 0u;
}

fn deposit_volume_ok(v: f32) -> bool {
  return deposit_finite(v) && v >= DEPOSIT_MIN_VOLUME && v <= DEPOSIT_MAX_VOLUME;
}

fn deposit_buffers_ok() -> bool {
  let count = depositParams.control.x;
  let maxDeposits = depositParams.control.y;
  let revision = depositParams.control.z;
  if (!deposit_enabled()) { return false; }
  if (count > DEPOSIT_MAX_PARTICLES) { return false; }
  if (maxDeposits == 0u || maxDeposits > DEPOSIT_MAX_PARTICLES) { return false; }
  if (revision < 1u) { return false; }
  if (!deposit_volume_ok(depositParams.volume.x)) { return false; }
  if (!deposit_finite(depositParams.volume.y)) { return false; }
  if (arrayLength(&depositStatus) < 4u) { return false; }
  if (arrayLength(&depositStepStatus) < 1u) { return false; }
  if (arrayLength(&depositPositions) < count) { return false; }
  if (arrayLength(&depositFloorContactBits) < count) { return false; }
  if (arrayLength(&depositRequestBits) < count) { return false; }
  if (arrayLength(&depositSlotInactive) < count) { return false; }
  if (arrayLength(&depositStaging) < maxDeposits) { return false; }
  return true;
}

fn deposit_step_ok() -> bool {
  // Same-step aggregate: refuse retirement when motion/density/frame failed.
  return atomicLoad(&depositStepStatus[0]) == 0u;
}

fn deposit_fail() {
  if (arrayLength(&depositStatus) > 0u) {
    atomicOr(&depositStatus[DEPOSIT_STATUS_FAIL], 1u);
  }
}

@compute @workgroup_size(64)
fn clearFloorFilmDeposit(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < 4u && id.x < arrayLength(&depositStatus)) {
    if (deposit_clear_counters()) {
      atomicStore(&depositStatus[id.x], 0u);
    }
  }
  if (id.x == 0u) {
    if (!deposit_buffers_ok()) {
      deposit_fail();
    }
  }
}

@compute @workgroup_size(64)
fn stageFloorFilmDeposit(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (!deposit_buffers_ok()) {
    if (i == 0u) { deposit_fail(); }
    return;
  }
  if (atomicLoad(&depositStatus[DEPOSIT_STATUS_FAIL]) != 0u) { return; }
  if (!deposit_step_ok()) { return; }
  let count = depositParams.control.x;
  if (i >= count) { return; }

  // Already retired: preserve accounting; ensure renderer-visible inactive w.
  if (depositSlotInactive[i] != 0u) {
    let p = depositPositions[i];
    if (deposit_finite3(p.xyz)) {
      depositPositions[i] = vec4f(p.xyz, 0.0);
    }
    return;
  }

  if (depositRequestBits[i] == 0u) { return; }
  // Require committed same-step floor-contact evidence (opt-in binding 8 path).
  if (depositFloorContactBits[i] == 0u) { return; }

  let p = depositPositions[i];
  if (!deposit_finite3(p.xyz) || abs(p.x) > DEPOSIT_LOCAL_ABS || abs(p.y) > DEPOSIT_LOCAL_ABS
    || abs(p.z) > DEPOSIT_LOCAL_ABS) {
    deposit_fail();
    return;
  }
  // Live solver slots must be distinguishable from inactive (w!=0).
  if (!(p.w != 0.0) || !deposit_finite(p.w)) {
    return;
  }

  let volume = depositParams.volume.x;
  let maxDeposits = depositParams.control.y;
  let slot = atomicAdd(&depositStatus[DEPOSIT_STATUS_COUNT], 1u);
  if (slot >= maxDeposits) {
    // Failed capacity: leave particle live; do not mark inactive.
    atomicAdd(&depositStatus[DEPOSIT_STATUS_CAPACITY], 1u);
    return;
  }

  // Durable accepted deposit representation BEFORE retirement.
  depositStaging[slot] = vec4f(p.x, p.z, volume, bitcast<f32>(i));
  depositSlotInactive[i] = 1u;
  depositPositions[i] = vec4f(p.xyz, 0.0);
  atomicAdd(&depositStatus[DEPOSIT_STATUS_VOLUME_WORDS], bitcast<u32>(volume));
}

@compute @workgroup_size(64)
fn resetFloorFilmDepositSlots(@builtin(global_invocation_id) id: vec3u) {
  // Upload/reset path: clear inactive flags only; staging retained by host policy.
  let i = id.x;
  let count = depositParams.control.x;
  if (i >= count || i >= arrayLength(&depositSlotInactive)) { return; }
  if (!deposit_enabled()) { return; }
  depositSlotInactive[i] = 0u;
}
