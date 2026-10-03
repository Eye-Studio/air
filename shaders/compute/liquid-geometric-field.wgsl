// Standalone Zhu/Bridson-style geometric weighted-center field prototype.
// NOT physical density, NOT an SDF guarantee, NOT ordinary game surface runtime.
// Host owns CPU reference, Vulkan harness, volume gates and r = cbrt(3V/(4pi)).
// Output per query: vec4(phi, 0, 0, 0) with phi = r - |weighted mean (p-x)|, or -h.

const GEO_F32_MAX: f32 = 3.4028234663852886e38;
const GEO_LOCAL_ABS_MAX: f32 = 4096.0;
const GEO_MAX_QUERIES: u32 = 4096u;
const GEO_MAX_PARTICLES: u32 = 8192u;
const GEO_MAX_VISITS: u32 = 8192u;
const GEO_MAX_PRODUCT: u32 = 16777216u;
const GEO_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const GEO_FLAG_INVALID_METADATA: u32 = 1u;
const GEO_FLAG_INVALID_DATA: u32 = 2u;
const GEO_FLAG_VISIT_BUDGET: u32 = 4u;

struct GeoUniforms {
  control: vec4u, // queryCount, particleCount, maxVisits, 0
  metric: vec4f,  // h, r, 0, 0
}

@group(0) @binding(0) var<uniform> geoUniforms: GeoUniforms;
@group(0) @binding(1) var<storage, read> geoQueries: array<vec4f>;
@group(0) @binding(2) var<storage, read> geoParticles: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> geoCandidate: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> geoStatus: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> geoPublished: array<vec4f>;
@group(0) @binding(6) var<storage, read> geoFrozen: array<vec4f>;

fn geoFinite(x: f32) -> bool {
  return abs(x) <= GEO_F32_MAX;
}

fn geoFinite3(v: vec3f) -> bool {
  return geoFinite(v.x) && geoFinite(v.y) && geoFinite(v.z);
}

fn geoFinite4(v: vec4f) -> bool {
  return geoFinite3(v.xyz) && geoFinite(v.w);
}

fn geoTwoSum(a: f32, b: f32) -> vec2f {
  // Rounding barriers prevent backend reassociation from erasing the residual.
  let sum = clamp(a + b, -GEO_F32_MAX, GEO_F32_MAX);
  let virtualB = clamp(sum - a, -GEO_F32_MAX, GEO_F32_MAX);
  let recoveredA = clamp(sum - virtualB, -GEO_F32_MAX, GEO_F32_MAX);
  let errorA = clamp(a - recoveredA, -GEO_F32_MAX, GEO_F32_MAX);
  let errorB = clamp(b - virtualB, -GEO_F32_MAX, GEO_F32_MAX);
  return vec2f(sum, errorA + errorB);
}

fn geoAddPair(a: vec2f, b: vec2f) -> vec2f {
  let sum = geoTwoSum(a.x, b.x);
  return geoTwoSum(sum.x, sum.y + a.y + b.y);
}

fn geoProduct(a: f32, b: f32) -> vec2f {
  let product = clamp(a * b, -GEO_F32_MAX, GEO_F32_MAX);
  return vec2f(product, fma(a, b, -product));
}

fn geoSquare(a: f32) -> vec2f {
  return geoProduct(a, a);
}

fn geoSquarePair(a: vec2f) -> vec2f {
  return geoAddPair(geoSquare(a.x), vec2f(2.0 * a.x * a.y, a.y * a.y));
}

fn geoOutsideComponent(a: vec2f, support: f32) -> bool {
  return abs(a.x) > support || (abs(a.x) == support
    && ((a.x > 0.0 && a.y >= 0.0) || (a.x < 0.0 && a.y <= 0.0)));
}

fn geoScaledLength(v: vec3f) -> f32 {
  let scale = max(max(abs(v.x), abs(v.y)), abs(v.z));
  if (scale == 0.0) { return 0.0; }
  return scale * length(v / scale);
}

fn geoValidRecord(v: vec4f) -> bool {
  return geoFinite4(v) && all(abs(v.xyz) <= vec3f(GEO_LOCAL_ABS_MAX));
}

fn geoStatusReady() -> bool {
  return arrayLength(&geoStatus) >= 4u;
}

fn geoFailMetadata() {
  if (geoStatusReady()) {
    atomicOr(&geoStatus[0], GEO_FLAG_INVALID_METADATA);
  }
}

fn geoFailData() {
  if (geoStatusReady()) {
    atomicOr(&geoStatus[0], GEO_FLAG_INVALID_DATA);
    atomicAdd(&geoStatus[3], 1u);
  }
}

fn geoFailVisitBudget() {
  if (geoStatusReady()) {
    atomicOr(&geoStatus[0], GEO_FLAG_VISIT_BUDGET);
  }
}

fn geoGlobalFailed() -> bool {
  return !geoStatusReady() || atomicLoad(&geoStatus[0]) != 0u;
}

fn geoMetadataOk() -> bool {
  let control = geoUniforms.control;
  let metric = geoUniforms.metric;
  let queryCount = control.x;
  let particleCount = control.y;
  let maxVisits = control.z;
  if (control.w != 0u) {
    return false;
  }
  if (queryCount < 1u || queryCount > GEO_MAX_QUERIES) {
    return false;
  }
  if (particleCount > GEO_MAX_PARTICLES) {
    return false;
  }
  if (maxVisits < 1u || maxVisits > GEO_MAX_VISITS) {
    return false;
  }
  let productFactor = max(particleCount, 1u);
  if (queryCount > GEO_MAX_PRODUCT / productFactor) {
    return false;
  }
  if (!geoFinite4(metric) || metric.z != 0.0 || metric.w != 0.0) {
    return false;
  }
  let support = metric.x;
  let radius = metric.y;
  if (!(support >= GEO_MIN_NORMAL) || support > 1.0 || !geoFinite(support)) {
    return false;
  }
  if (!(radius >= GEO_MIN_NORMAL) || !(radius < support) || !geoFinite(radius)) {
    return false;
  }
  if (arrayLength(&geoQueries) < queryCount) {
    return false;
  }
  if (arrayLength(&geoParticles) < particleCount) {
    return false;
  }
  if (arrayLength(&geoCandidate) < queryCount) {
    return false;
  }
  if (arrayLength(&geoPublished) < queryCount) {
    return false;
  }
  if (arrayLength(&geoFrozen) < queryCount) {
    return false;
  }
  if (arrayLength(&geoFrozen) < arrayLength(&geoPublished)) {
    return false;
  }
  if (!geoStatusReady()) {
    return false;
  }
  return true;
}

@compute @workgroup_size(64)
fn clearGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  // Lane 0 alone owns every status word to avoid clear-time races.
  if (gid.x != 0u) {
    return;
  }
  if (!geoStatusReady()) {
    return;
  }
  atomicStore(&geoStatus[0], 0u);
  atomicStore(&geoStatus[1], 0u);
  atomicStore(&geoStatus[2], 0u);
  atomicStore(&geoStatus[3], 0u);
  if (!geoMetadataOk()) {
    geoFailMetadata();
  }
}

@compute @workgroup_size(64)
fn reconstructGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  let queryIndex = gid.x;
  if (geoGlobalFailed()) {
    return;
  }
  let queryCount = geoUniforms.control.x;
  let particleCount = geoUniforms.control.y;
  let maxVisits = geoUniforms.control.z;
  let support = geoUniforms.metric.x;
  let radius = geoUniforms.metric.y;
  if (queryIndex >= queryCount) {
    return;
  }
  if (queryIndex >= arrayLength(&geoQueries) || queryIndex >= arrayLength(&geoCandidate)) {
    geoFailData();
    return;
  }

  // Required scan is the full particle set; never truncate to the visit budget.
  if (particleCount > maxVisits) {
    geoFailVisitBudget();
    return;
  }

  let query = geoQueries[queryIndex];
  if (!geoValidRecord(query)) {
    geoFailData();
    return;
  }

  var sumWeight = vec2f(0.0);
  var sumDisplacement = vec3f(0.0);
  var sumDisplacementLow = vec3f(0.0);
  let supportExponent = frexp(support).exp;
  let scaledSupport = ldexp(support, -supportExponent);
  for (var particleIndex = 0u; particleIndex < particleCount; particleIndex = particleIndex + 1u) {
    if (geoGlobalFailed()) {
      return;
    }
    atomicAdd(&geoStatus[2], 1u);
    if (particleIndex >= arrayLength(&geoParticles)) {
      geoFailData();
      return;
    }
    let particle = geoParticles[particleIndex];
    if (!geoValidRecord(particle)) {
      geoFailData();
      return;
    }
    // Local displacement avoids absolute-coordinate cancellation in the mean.
    let deltaX = geoTwoSum(particle.x, -query.x);
    let deltaY = geoTwoSum(particle.y, -query.y);
    let deltaZ = geoTwoSum(particle.z, -query.z);
    let displacement = vec3f(deltaX.x, deltaY.x, deltaZ.x);
    if (!geoFinite3(displacement)) {
      geoFailData();
      return;
    }
    // Reject outside the enclosing cube before any tiny-metric division.
    if (geoOutsideComponent(deltaX, support) || geoOutsideComponent(deltaY, support)
      || geoOutsideComponent(deltaZ, support)) { continue; }
    // Exact power-of-two scaling prevents squared-distance underflow. Keep
    // low product/sum words when deciding the compact support boundary.
    let scaled = ldexp(displacement, vec3i(-supportExponent));
    let low = ldexp(vec3f(deltaX.y, deltaY.y, deltaZ.y), vec3i(-supportExponent));
    var deficit = geoSquare(scaledSupport);
    deficit = geoAddPair(deficit, -geoSquarePair(vec2f(scaled.x, low.x)));
    deficit = geoAddPair(deficit, -geoSquarePair(vec2f(scaled.y, low.y)));
    deficit = geoAddPair(deficit, -geoSquarePair(vec2f(scaled.z, low.z)));
    let oneMinusQ2 = (deficit.x + deficit.y) / (scaledSupport * scaledSupport);
    if (oneMinusQ2 > 0.0) {
      let weight = oneMinusQ2 * oneMinusQ2 * oneMinusQ2;
      if (!geoFinite(weight) || !(weight >= GEO_MIN_NORMAL)) {
        geoFailData();
        return;
      }
      // No epsilon discard of small weights; accumulate every in-support term.
      // Compensated accumulation keeps long neighborhoods from drifting.
      sumWeight = geoAddPair(sumWeight, vec2f(weight, 0.0));
      for (var axis = 0u; axis < 3u; axis++) {
        let contribution = geoAddPair(geoProduct(weight, scaled[axis]), geoProduct(weight, low[axis]));
        let total = geoAddPair(vec2f(sumDisplacement[axis], sumDisplacementLow[axis]), contribution);
        sumDisplacement[axis] = total.x;
        sumDisplacementLow[axis] = total.y;
      }
      if (!geoFinite(sumWeight.x) || !geoFinite(sumWeight.y)
        || !geoFinite3(sumDisplacement) || !geoFinite3(sumDisplacementLow)) {
        geoFailData();
        return;
      }
    }
  }

  if (geoGlobalFailed()) {
    return;
  }

  var phi = -support;
  let weightTotal = sumWeight.x + sumWeight.y;
  if (weightTotal > 0.0) {
    let meanDisplacement = (sumDisplacement + sumDisplacementLow) / weightTotal;
    if (!geoFinite3(meanDisplacement)) {
      geoFailData();
      return;
    }
    let meanLength = ldexp(geoScaledLength(meanDisplacement), supportExponent);
    if (!geoFinite(meanLength)) {
      geoFailData();
      return;
    }
    phi = radius - meanLength;
  }
  if (!geoFinite(phi)) {
    geoFailData();
    return;
  }

  geoCandidate[queryIndex] = vec4f(phi, 0.0, 0.0, 0.0);
  atomicAdd(&geoStatus[1], 1u);
}

@compute @workgroup_size(64)
fn publishGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  let publishIndex = gid.x;
  let publishedLength = arrayLength(&geoPublished);
  let frozenLength = arrayLength(&geoFrozen);
  if (publishIndex >= publishedLength) {
    return;
  }
  // Short published/frozen fixtures: return with no writes (host rejects them).
  // Never introduce new failure flags after copy decisions begin.
  if (!geoStatusReady()) {
    return;
  }
  let queryCount = geoUniforms.control.x;
  if (frozenLength < publishedLength) {
    return;
  }

  let failed = atomicLoad(&geoStatus[0]) != 0u
    || atomicLoad(&geoStatus[1]) != queryCount
    || atomicLoad(&geoStatus[2]) != queryCount * geoUniforms.control.y
    || atomicLoad(&geoStatus[3]) != 0u;

  if (failed) {
    // Full frozen query allocation, including inactive capacity tail.
    geoPublished[publishIndex] = geoFrozen[publishIndex];
    return;
  }

  if (publishIndex < queryCount) {
    geoPublished[publishIndex] = geoCandidate[publishIndex];
  } else {
    geoPublished[publishIndex] = geoFrozen[publishIndex];
  }
}
