// Render-only isolated/remaining tags. Never writes solver positions or
// producer counters besides a fail-closed OR of isolation status[0].
// Output w=0 isolated (future coarse skip), w=1 remaining. Not a mass certificate.
// QA film staging entry points also OR film exclusions via authenticated particle
// indices (no x/z inference). Bindings 5..7 are statically unused by the default
// validate/copy entry points so existing 5-binding owners stay valid.
const TAG_F32_MAX: f32 = 3.4028234663852886e38;
const TAG_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const TAG_LOCAL_ABS: f32 = 4096.0;
const TAG_MAX_PARTICLES: u32 = 8192u;
const TAG_COMP_OUTPUT: u32 = 8194u;
const TAG_BIT_WORDS: u32 = 256u;

struct TagParams {
  control: vec4u, // count, filmRevision|0, 0, 0
}

@group(0) @binding(0) var<uniform> tags: TagParams;
@group(0) @binding(1) var<storage, read> originalParticles: array<vec4f>;
@group(0) @binding(2) var<storage, read> componentPublication: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> isolationStatus: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> taggedRenderParticles: array<vec4f>;
@group(0) @binding(5) var<storage, read> filmExclusionBits: array<u32>;
@group(0) @binding(6) var<storage, read> particleIndices: array<u32>;
@group(0) @binding(7) var<storage, read_write> filmMaskStatus: array<atomic<u32>>;

fn tag_finite(x: f32) -> bool { return abs(x) <= TAG_F32_MAX; }
fn tag_finite3(v: vec3f) -> bool { return tag_finite(v.x) && tag_finite(v.y) && tag_finite(v.z); }
fn tag_finite4(v: vec4f) -> bool { return tag_finite3(v.xyz) && tag_finite(v.w); }
fn tag_normal(x: f32) -> bool { return tag_finite(x) && abs(x) >= TAG_MIN_NORMAL; }

fn tag_fail() {
  if (arrayLength(&isolationStatus) > 0u) { atomicOr(&isolationStatus[0], 1u); }
}

fn tag_failed() -> bool {
  return arrayLength(&isolationStatus) < 4u || atomicLoad(&isolationStatus[0]) != 0u;
}

fn tag_particle_ok(p: vec4f) -> bool {
  return tag_finite4(p) && p.w == 1.0 && all(abs(p.xyz) <= vec3f(TAG_LOCAL_ABS));
}

fn tag_metrics_ok(m: vec4f) -> bool {
  if (!tag_finite4(m)) { return false; }
  if (!tag_normal(m.x) || !(m.x > 0.0)) { return false; }
  if (!tag_normal(m.y) || !(m.y > 0.0) || m.y > 1.0) { return false; }
  if (!tag_normal(m.z) || !(m.z > 0.0) || !(m.z < m.y)) { return false; }
  if (m.w < 2.0 || m.w > 16.0 || floor(m.w) != m.w) { return false; }
  return true;
}

fn tag_buffers_ok() -> bool {
  let count = tags.control.x;
  if (count > TAG_MAX_PARTICLES) { return false; }
  if (tags.control.y != 0u || tags.control.z != 0u || tags.control.w != 0u) { return false; }
  if (arrayLength(&originalParticles) < count) { return false; }
  if (arrayLength(&componentPublication) < TAG_COMP_OUTPUT) { return false; }
  if (arrayLength(&isolationStatus) < 4u) { return false; }
  if (arrayLength(&taggedRenderParticles) < TAG_MAX_PARTICLES) { return false; }
  return true;
}

fn tag_copy_ready() -> bool {
  return tag_buffers_ok() && !tag_failed();
}

@compute @workgroup_size(1)
fn validateComponentTags(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!tag_buffers_ok()) { tag_fail(); return; }
  if (atomicLoad(&isolationStatus[0]) != 0u) { tag_fail(); return; }
  let count = tags.control.x;
  if (atomicLoad(&isolationStatus[1]) != count) { tag_fail(); return; }
  let header = bitcast<vec4u>(componentPublication[0]);
  if (header.x != 1u || header.y != count || header.z > count || header.w != 0u) {
    tag_fail();
    return;
  }
  if (!tag_metrics_ok(componentPublication[1])) { tag_fail(); return; }
  if (atomicLoad(&isolationStatus[3]) != header.z) { tag_fail(); return; }
  var eligible = 0u;
  for (var i = 0u; i < count; i++) {
    let orig = originalParticles[i];
    let rec = componentPublication[2u + i];
    if (!tag_particle_ok(orig)) { tag_fail(); return; }
    if (!tag_finite4(rec) || any(rec.xyz != orig.xyz) || (rec.w != 0.0 && rec.w != 1.0)) { tag_fail(); return; }
    if (rec.w == 1.0) { eligible = eligible + 1u; }
  }
  if (eligible != header.z) { tag_fail(); return; }
  for (var i = count; i < TAG_MAX_PARTICLES; i++) {
    if (any(componentPublication[2u + i] != vec4f(0.0))) { tag_fail(); return; }
  }
}

@compute @workgroup_size(64)
fn copyComponentTags(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= TAG_MAX_PARTICLES) { return; }
  if (!tag_copy_ready()) { return; }
  if (i >= arrayLength(&taggedRenderParticles)) { return; }
  let count = tags.control.x;
  if (i >= count) {
    taggedRenderParticles[i] = vec4f(0.0);
    return;
  }
  let orig = originalParticles[i];
  let rec = componentPublication[2u + i];
  taggedRenderParticles[i] = vec4f(orig.xyz, 1.0 - rec.w);
}

fn tag_film_bit(index: u32) -> bool {
  let word = index >> 5u;
  let bit = 1u << (index & 31u);
  return (filmExclusionBits[word] & bit) != 0u;
}

fn tag_film_buffers_ok() -> bool {
  let count = tags.control.x;
  let revision = tags.control.y;
  if (count > TAG_MAX_PARTICLES) { return false; }
  if (revision < 1u) { return false; }
  if (tags.control.z != 0u || tags.control.w != 0u) { return false; }
  if (arrayLength(&originalParticles) < count) { return false; }
  if (arrayLength(&componentPublication) < TAG_COMP_OUTPUT) { return false; }
  if (arrayLength(&isolationStatus) < 4u) { return false; }
  if (arrayLength(&taggedRenderParticles) < TAG_MAX_PARTICLES) { return false; }
  if (arrayLength(&filmExclusionBits) < TAG_BIT_WORDS) { return false; }
  if (arrayLength(&particleIndices) < count) { return false; }
  if (arrayLength(&filmMaskStatus) < 4u) { return false; }
  return true;
}

fn tag_film_copy_ready() -> bool {
  return tag_film_buffers_ok() && !tag_failed()
    && arrayLength(&filmMaskStatus) >= 4u && atomicLoad(&filmMaskStatus[0]) == 0u;
}

// QA staging: isolation OR authenticated film exclusion -> w=0. Mapping is the
// explicit particleIndices[slot]==slot contract; never infer from x/z.
@compute @workgroup_size(1)
fn validateComponentTagsWithFilm(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!tag_film_buffers_ok()) { tag_fail(); return; }
  if (atomicLoad(&isolationStatus[0]) != 0u) { tag_fail(); return; }
  if (atomicLoad(&filmMaskStatus[0]) != 0u) { tag_fail(); return; }
  let count = tags.control.x;
  let revision = tags.control.y;
  if (atomicLoad(&isolationStatus[1]) != count) { tag_fail(); return; }
  if (atomicLoad(&filmMaskStatus[1]) != count) { tag_fail(); return; }
  if (atomicLoad(&filmMaskStatus[2]) != revision) { tag_fail(); return; }
  let header = bitcast<vec4u>(componentPublication[0]);
  if (header.x != 1u || header.y != count || header.z > count || header.w != 0u) {
    tag_fail();
    return;
  }
  if (!tag_metrics_ok(componentPublication[1])) { tag_fail(); return; }
  if (atomicLoad(&isolationStatus[3]) != header.z) { tag_fail(); return; }
  var eligible = 0u;
  for (var i = 0u; i < count; i++) {
    let particleIndex = particleIndices[i];
    if (particleIndex != i) { tag_fail(); return; }
    let orig = originalParticles[i];
    let rec = componentPublication[2u + i];
    if (!tag_particle_ok(orig)) { tag_fail(); return; }
    if (!tag_finite4(rec) || any(rec.xyz != orig.xyz) || (rec.w != 0.0 && rec.w != 1.0)) { tag_fail(); return; }
    if (rec.w == 1.0) { eligible = eligible + 1u; }
  }
  if (eligible != header.z) { tag_fail(); return; }
  for (var i = count; i < TAG_MAX_PARTICLES; i++) {
    if (any(componentPublication[2u + i] != vec4f(0.0))) { tag_fail(); return; }
  }
}

@compute @workgroup_size(64)
fn copyComponentTagsWithFilm(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= TAG_MAX_PARTICLES) { return; }
  if (!tag_film_copy_ready()) { return; }
  if (i >= arrayLength(&taggedRenderParticles)) { return; }
  let count = tags.control.x;
  if (i >= count) {
    taggedRenderParticles[i] = vec4f(0.0);
    return;
  }
  let particleIndex = particleIndices[i];
  if (particleIndex != i) { tag_fail(); return; }
  let orig = originalParticles[i];
  let rec = componentPublication[2u + i];
  let isolated = rec.w == 1.0;
  let filmed = tag_film_bit(particleIndex);
  // Preserve w=0 from either isolation or film; remainder stays w=1.
  taggedRenderParticles[i] = vec4f(orig.xyz, select(1.0, 0.0, isolated || filmed));
}
