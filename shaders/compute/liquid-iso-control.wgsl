// Bounded iso search over certified integer volume endpoints. This stage must
// follow reduction for state.current; never substitute a midpoint volume.
struct LiquidIsoPolicy {
  minimum: vec2u,
  maximum: vec2u,
  budget: vec4u, // maxQueries, expectedCells, reserved0, reserved0
  boundary: vec4f, // maximum boundary scalar, reserved zeros
}
@group(0) @binding(0) var<uniform> lic: LiquidIsoPolicy;
@group(0) @binding(1) var<storage, read> licReduction: array<u32>;
// loIso,hiIso,current,accepted (f32 bits), status,queries,error,phase,4reserved.
// status:0 live,1 accepted,2 refine current query,3 failed,4 budget exhausted.
// phase:0 certify excess low,1 certify deficit high,2 bisect certified bracket.
@group(0) @binding(2) var<storage, read_write> licState: array<u32>;

fn licLess(a: vec2u, b: vec2u) -> bool {
  return a.y < b.y || (a.y == b.y && a.x < b.x);
}
fn licNormalFinite(v: f32) -> bool {
  let b = bitcast<u32>(v) & 0x7fffffffu;
  return b == 0u || (b >= 0x00800000u && b < 0x7f800000u);
}
fn licFail(flag: u32) {
  licState[4] = 3u;
  licState[6] |= flag;
}

@compute @workgroup_size(1)
fn advanceLiquidIso() {
  if (arrayLength(&licState) != 12u) { return; }
  if (licState[4] != 0u) { return; }
  let low = bitcast<f32>(licState[0]);
  let high = bitcast<f32>(licState[1]);
  let current = bitcast<f32>(licState[2]);
  let phase = licState[7];
  if (arrayLength(&licReduction) != 8u ||
      lic.budget.x == 0u || lic.budget.x > 32u || lic.budget.y == 0u || lic.budget.y > 250047u ||
      any(lic.budget.zw != vec2u(0u)) || any(bitcast<vec3u>(lic.boundary.yzw) != vec3u(0u)) ||
      licLess(lic.maximum, lic.minimum) || !licNormalFinite(lic.boundary.x) ||
      all(lic.minimum == vec2u(0u)) ||
      !licNormalFinite(low) || !licNormalFinite(high) || !licNormalFinite(current) ||
      !(low < high) || !(low > lic.boundary.x) || current < low || current > high ||
      phase > 2u || (phase == 0u && current != low) || (phase == 1u && current != high) ||
      (phase == 2u && !(current > low && current < high)) ||
      licState[6] != 0u || licState[8] != 0u || licState[9] != 0u || licState[10] != 0u || licState[11] != 0u) {
    licFail(1u); return;
  }
  if (licState[5] >= lic.budget.x) { licState[4] = 4u; return; }
  licState[5] += 1u;
  let lower = vec2u(licReduction[4], licReduction[5]);
  let upper = vec2u(licReduction[6], licReduction[7]);
  if (licReduction[0] != 0u || licReduction[1] != lic.budget.y ||
      licReduction[2] != 1u || licReduction[3] != 0u || licLess(upper, lower)) {
    licFail(2u); return;
  }
  if (!licLess(lower, lic.minimum) && !licLess(lic.maximum, upper)) {
    licState[3] = licState[2]; licState[4] = 1u; return;
  }
  let excess = licLess(lic.maximum, lower);
  let deficit = licLess(upper, lic.minimum);
  if (!excess && !deficit) { licState[4] = 2u; return; }
  if (phase == 0u) {
    if (!excess) { licFail(4u); return; }
    if (licState[5] >= lic.budget.x) { licState[4] = 4u; return; }
    licState[7] = 1u; licState[2] = licState[1]; return;
  }
  if (phase == 1u) {
    if (!deficit) { licFail(4u); return; }
    licState[7] = 2u;
  } else if (excess) {
    licState[0] = licState[2];
  } else {
    licState[1] = licState[2];
  }
  if (licState[5] >= lic.budget.x) { licState[4] = 4u; return; }
  let nextLow = bitcast<f32>(licState[0]);
  let nextHigh = bitcast<f32>(licState[1]);
  let next = nextLow * 0.5 + nextHigh * 0.5;
  if (!licNormalFinite(next) || !(next > nextLow) || !(next < nextHigh)) {
    licState[4] = 2u; return;
  }
  licState[2] = bitcast<u32>(next);
}
