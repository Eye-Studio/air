// Opt-in glass floor-film solver deposit / slot retirement.
// Reuses committed floor-contact evidence; does not invent proximity film.
// Mark a slot inactive only after its authored volume is written into the
// bounded accepted deposit staging buffer. Capacity failure leaves the particle live.
// Staging appends persist for the whole upload epoch (no mid-epoch counter clear).
// Accepted film volume is authoritative acceptedCount * immutable per-slot volume.
// Gameplay retention (flag bit2): same-step contact + committed velocity settle +
// grounded local Y; bounce/flight stay live. No host readback.
// Canonical motion ABI (bindings 0..7) is unchanged. Deposit uses ≤8 storage buffers.

const DEPOSIT_F32_MAX: f32 = 3.4028234663852886e38;
const DEPOSIT_LOCAL_ABS: f32 = 4096.0;
const DEPOSIT_MAX_PARTICLES: u32 = 8192u;
const DEPOSIT_MIN_VOLUME: f32 = 1.0e-18;
const DEPOSIT_MAX_VOLUME: f32 = 0.5;
const DEPOSIT_STATUS_FAIL: u32 = 0u;
const DEPOSIT_STATUS_COUNT: u32 = 1u;
const DEPOSIT_STATUS_CAPACITY: u32 = 2u;
// Status word 3 reserved; do not bitcast-add floats. Host volume = count * volume.x.
const DEPOSIT_FLAG_ENABLE: u32 = 1u;
const DEPOSIT_FLAG_EPOCH_CLEAR: u32 = 2u;
const DEPOSIT_FLAG_GAMEPLAY_RETENTION: u32 = 4u;
/** When set, depositRequestBits[i]!=0 is also required (host veto / explicit bits). */
const DEPOSIT_FLAG_REQUEST_GATE: u32 = 8u;

struct FloorFilmDepositParams {
  // count, maxDeposits, revision, flags (bit0=enable, bit1=epoch-reset clear only,
  // bit2=gameplay retention from contact+velocity+grounded geometry)
  control: vec4u,
  // authored particle volume m^3, floorY, settleSpeedThreshold m/s, groundedMaxLocalY m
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
@group(0) @binding(8) var<storage, read> depositVelocities: array<vec4f>;

fn deposit_finite(x: f32) -> bool { return abs(x) <= DEPOSIT_F32_MAX; }
fn deposit_finite3(v: vec3f) -> bool {
  return deposit_finite(v.x) && deposit_finite(v.y) && deposit_finite(v.z);
}

fn deposit_enabled() -> bool {
  return (depositParams.control.w & DEPOSIT_FLAG_ENABLE) != 0u;
}

fn deposit_epoch_clear() -> bool {
  return (depositParams.control.w & DEPOSIT_FLAG_EPOCH_CLEAR) != 0u;
}

fn deposit_gameplay_retention() -> bool {
  return (depositParams.control.w & DEPOSIT_FLAG_GAMEPLAY_RETENTION) != 0u;
}

fn deposit_request_gate() -> bool {
  return (depositParams.control.w & DEPOSIT_FLAG_REQUEST_GATE) != 0u;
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
  if (arrayLength(&depositVelocities) < count) { return false; }
  if (deposit_gameplay_retention()) {
    let settle = depositParams.volume.z;
    let groundedMaxY = depositParams.volume.w;
    if (!(settle >= 0.0) || !deposit_finite(settle) || settle > 64.0) { return false; }
    if (!deposit_finite(groundedMaxY) || abs(groundedMaxY) > DEPOSIT_LOCAL_ABS) { return false; }
  }
  return true;
}

fn deposit_step_ok() -> bool {
  // Real commit/density/motion status — not a test stub. Bind the full 528B
  // (132 u32) aggregate buffer. Folded fail lives at [0]; density/motion stage
  // slices are at 256/512 bytes ([64]/[128]). Refuse if any lane failed, even
  // when a fold was skipped and aggregate [0] stayed clear.
  if (arrayLength(&depositStepStatus) < 132u) { return false; }
  if (atomicLoad(&depositStepStatus[0]) != 0u) { return false; }
  if (atomicLoad(&depositStepStatus[64]) != 0u) { return false; }
  if (atomicLoad(&depositStepStatus[128]) != 0u) { return false; }
  return true;
}

fn deposit_fail() {
  if (arrayLength(&depositStatus) > 0u) {
    atomicOr(&depositStatus[DEPOSIT_STATUS_FAIL], 1u);
  }
}

// Saturating reservation: accepted count never exceeds maxDeposits and does not
// grow on capacity failure.
fn deposit_try_reserve(maxDeposits: u32) -> u32 {
  loop {
    let cur = atomicLoad(&depositStatus[DEPOSIT_STATUS_COUNT]);
    if (cur >= maxDeposits) {
      atomicAdd(&depositStatus[DEPOSIT_STATUS_CAPACITY], 1u);
      return 0xffffffffu;
    }
    let r = atomicCompareExchangeWeak(&depositStatus[DEPOSIT_STATUS_COUNT], cur, cur + 1u);
    if (r.exchanged) {
      return cur;
    }
  }
  return 0xffffffffu;
}

@compute @workgroup_size(64)
fn clearFloorFilmDeposit(@builtin(global_invocation_id) id: vec3u) {
  // Epoch-reset clear only (upload path). Never clear mid-epoch accepted count
  // while retired slots remain; that would overwrite staging on the next append.
  // Failed preflight: set fail bit only — no status wipe, staging, or slot mutation.
  if (!deposit_buffers_ok()) {
    if (id.x == 0u) { deposit_fail(); }
    return;
  }
  if (deposit_epoch_clear() && id.x < 4u && id.x < arrayLength(&depositStatus)) {
    atomicStore(&depositStatus[id.x], 0u);
  }
}

@compute @workgroup_size(64)
fn stageFloorFilmDeposit(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (!deposit_buffers_ok()) {
    if (i == 0u) { deposit_fail(); }
    return;
  }
  // Failed preflight: no contact generation, staging, or slot mutation.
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

  // Require committed same-step floor-contact evidence (motion binding 8 path).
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

  if (deposit_request_gate() && depositRequestBits[i] == 0u) { return; }

  if (deposit_gameplay_retention()) {
    // Real gameplay producer: contact ∧ settled speed (incl. vertical rebound) ∧
    // grounded local Y. Rejected bounce/flight remain live (early return).
    let v = depositVelocities[i];
    if (!deposit_finite3(v.xyz)) {
      deposit_fail();
      return;
    }
    let speed = length(v.xyz);
    if (speed > depositParams.volume.z) { return; }
    if (p.y > depositParams.volume.w) { return; }
  } else if (!deposit_request_gate()) {
    // Non-gameplay deposit always needs an explicit request gate.
    return;
  }

  let volume = depositParams.volume.x;
  let maxDeposits = depositParams.control.y;
  let slot = deposit_try_reserve(maxDeposits);
  if (slot == 0xffffffffu) {
    // Failed capacity: leave particle live; accepted count unchanged.
    return;
  }

  // Durable accepted deposit representation BEFORE retirement (persistent append).
  depositStaging[slot] = vec4f(p.x, p.z, volume, bitcast<f32>(i));
  depositSlotInactive[i] = 1u;
  depositPositions[i] = vec4f(p.xyz, 0.0);
  // Authoritative sum is acceptedCount * volume (immutable per slot); no float bitcast add.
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
