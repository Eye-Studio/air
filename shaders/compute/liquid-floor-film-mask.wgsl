// Opt-in render-only floor-film exclusion staging. Never writes solver/fluid
// positions. Stages a second vec4f stream (transferred w=0) for coarse
// reconstruction plus exclusion bits for pre-cap consumers. Fail closed before
// any publication. Does NOT remove cap geometry or mutate film/fluid state.
const MASK_F32_MAX: f32 = 3.4028234663852886e38;
const MASK_LOCAL_ABS: f32 = 4096.0;
const MASK_MAX_PARTICLES: u32 = 8192u;
const MASK_BIT_WORDS: u32 = 256u; // 8192 / 32

struct FilmMaskParams {
  control: vec4u, // count, revision, maskCount, 0
}

@group(0) @binding(0) var<uniform> mask: FilmMaskParams;
@group(0) @binding(1) var<storage, read> originalParticles: array<vec4f>;
@group(0) @binding(2) var<storage, read> transferIndices: array<u32>;
@group(0) @binding(3) var<storage, read_write> maskStatus: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> maskedRenderParticles: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> exclusionBits: array<u32>;

fn mask_finite(x: f32) -> bool { return abs(x) <= MASK_F32_MAX; }
fn mask_finite3(v: vec3f) -> bool { return mask_finite(v.x) && mask_finite(v.y) && mask_finite(v.z); }
fn mask_finite4(v: vec4f) -> bool { return mask_finite3(v.xyz) && mask_finite(v.w); }

fn mask_fail() {
  if (arrayLength(&maskStatus) > 0u) { atomicOr(&maskStatus[0], 1u); }
}

fn mask_failed() -> bool {
  return arrayLength(&maskStatus) < 4u || atomicLoad(&maskStatus[0]) != 0u;
}

fn mask_particle_ok(p: vec4f) -> bool {
  return mask_finite4(p) && p.w == 1.0 && all(abs(p.xyz) <= vec3f(MASK_LOCAL_ABS));
}

fn mask_buffers_ok() -> bool {
  let count = mask.control.x;
  let revision = mask.control.y;
  let maskCount = mask.control.z;
  if (count > MASK_MAX_PARTICLES) { return false; }
  if (revision < 1u) { return false; }
  if (maskCount > count) { return false; }
  if (mask.control.w != 0u) { return false; }
  if (arrayLength(&originalParticles) < count) { return false; }
  if (arrayLength(&transferIndices) < maskCount) { return false; }
  if (arrayLength(&maskStatus) < 4u) { return false; }
  if (arrayLength(&maskedRenderParticles) < MASK_MAX_PARTICLES) { return false; }
  if (arrayLength(&exclusionBits) < MASK_BIT_WORDS) { return false; }
  return true;
}

fn mask_stage_ready() -> bool {
  return mask_buffers_ok() && !mask_failed();
}

fn mask_bit_test(index: u32) -> bool {
  let word = index >> 5u;
  let bit = 1u << (index & 31u);
  return (exclusionBits[word] & bit) != 0u;
}

@compute @workgroup_size(1)
fn validateFloorFilmMask(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!mask_buffers_ok()) { mask_fail(); return; }
  if (atomicLoad(&maskStatus[0]) != 0u) { mask_fail(); return; }
  let count = mask.control.x;
  let revision = mask.control.y;
  let maskCount = mask.control.z;
  // Same revision/count input as producer status; stale mismatch rejects.
  if (atomicLoad(&maskStatus[1]) != count) { mask_fail(); return; }
  if (atomicLoad(&maskStatus[2]) != revision) { mask_fail(); return; }
  if (atomicLoad(&maskStatus[3]) != maskCount) { mask_fail(); return; }

  for (var i = 0u; i < count; i++) {
    if (!mask_particle_ok(originalParticles[i])) { mask_fail(); return; }
  }

  // Fixed 256-word local scratch bitmap: O(maskCount) duplicate detection.
  // Fail closed — never write exclusionBits until every index validates.
  // Reject out-of-range before any variable scratch indexing.
  var scratch: array<u32, 256>;
  for (var w = 0u; w < MASK_BIT_WORDS; w++) {
    scratch[w] = 0u;
  }
  for (var m = 0u; m < maskCount; m++) {
    let index = transferIndices[m];
    if (index >= count) { mask_fail(); return; }
    let word = index >> 5u;
    let bit = 1u << (index & 31u);
    if ((scratch[word] & bit) != 0u) { mask_fail(); return; }
    scratch[word] = scratch[word] | bit;
  }

  // Publish exclusion bits only after every check passes (fail closed).
  for (var w = 0u; w < MASK_BIT_WORDS; w++) {
    exclusionBits[w] = scratch[w];
  }
}

@compute @workgroup_size(64)
fn stageFloorFilmMask(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= MASK_MAX_PARTICLES) { return; }
  if (!mask_stage_ready()) { return; }
  if (i >= arrayLength(&maskedRenderParticles)) { return; }
  let count = mask.control.x;
  if (i >= count) {
    maskedRenderParticles[i] = vec4f(0.0);
    return;
  }
  let orig = originalParticles[i];
  let excluded = mask_bit_test(i);
  // Transferred particles carry w=0 for coarse reconstruction skip; others w=1.
  // Stage never mutates fluid/solver positions.
  maskedRenderParticles[i] = vec4f(orig.xyz, select(1.0, 0.0, excluded));
}
