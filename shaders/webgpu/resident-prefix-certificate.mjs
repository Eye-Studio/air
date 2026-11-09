/**
 * Isolated candidate, NOT installed in any browser/native shader graph.
 *
 * Contract: all inputs are the actual f32 values read by ONE enabled resident
 * patch. The caller owns v1 payload/v2 directory validation and must already
 * have an exact resident hit at endT. True only licenses masking roots in
 * [0,endT]; it does not establish a hit, a miss, or patch residency.
 * Coordinates/footprint are scene meters, axes are the canonical raw axes,
 * rd/endT use the canonical ray parameterization (no normalization here).
 * Browser: index.html -> ray-pass-manifest.js -> ray-intersections.js.
 * Native: tools/assemble-shaders.mjs -> generated WGSL -> gfx/pipelines.rs
 * and gfx/shader_profile.rs. Integration belongs to the coordinator.
 *
 * Deliberately restricted domain (checked BEFORE arithmetic/conversion):
 * finite f32; every nonzero input magnitude >= 2^-16; ro, patchOrigin,
 * lo, hi <= 2^16 in magnitude; axes and rd <= 1; 0 < endT <= 2^10;
 * bodyCenter <= 2^24, with at least one component >= 2^20 in magnitude.
 * No orthogonality assumption. Tiny axes, close bodies, edges and mixed-sign
 * hemispheres fall back. CPU rejects non-f32 numbers rather than rounding them.
 *
 * Enclosure derivation:
 * 1. Round rd and axes outward to an integer /256 lattice. ceil(endT) and
 *    floor/ceil(ro) enclose the entire ray AABB, including correlations lost.
 *    Signed i32 division truncates; the extra +/-1 encloses both directions.
 *    Subtract outward integer patchOrigin bounds; multiply four interval corners.
 *    Largest dot accumulator < 3*132100*256+4096 < 2^27: NO i32 overflow.
 *    All float scaling is by exact powers of two; floor/ceil are exact here.
 * 2. Canonical XZ is the polynomial sum_i((ro_i+rd_i*t-origin_i)*axis_i).
 *    Its expanded absolute term sum < 3*(2^16+2^10+2^16) < 2^19.
 *    Any sum/product reassociation (including distribution) has <32 rounding
 *    sites and magnitude <2^20; directed rounding costs <=2^-3 per site
 *    AFTER propagation. In particular, multiplying rd*axis first can amplify
 *    its error by t<=2^10, but that site's error is <=2^-23, hence <=2^-13
 *    after propagation. The other product orderings have factors <=1 after
 *    rounding the large factor. Thus total <4 meters; 16 meters is an outward
 *    power-of-two bound, also covering all FTZ losses (<32*2^-116).
 *    Fusion is at least as accurate. Strict integer footprint comparisons with
 *    +/-16m padding reject boundary uncertainty; this is NOT a free epsilon.
 * 3. Canonical radial components ro+rd*t-bodyCenter have <4 rounding sites,
 *    magnitude <2^25 and directed error <16m, including FTZ. Demand >128m
 *    signed separation for EVERY nonzero up component. Every radial_i*up_i
 *    is then positive (or up_i is exactly zero), with no dot cancellation.
 *    The distant-center guard gives length >2^19, while length <2^26.
 *    Squares/sums, inverseSqrt (2 ULP), and division (2.5 ULP) therefore stay
 *    finite, normal and positive. Each nonzero normalized product is >2^-36
 *    before its tiny relative rounding error. Reordering/fusing the positive
 *    sum or moving the positive common divisor cannot change its sign. This
 *    avoids equating sign(dot(radial,up)) with an unbounded normalize result.
 *    Even distributing the squared differences cannot destroy the denominator:
 *    ||position||/||center|| < 1/8, so the absolute expanded squared-term sum
 *    divided by ||position-center||^2 is <(9/7)^2<2. Fewer than 128 sites give
 *    gamma128=128*2^-23/(1-128*2^-23)<2^-15, hence relative error <2^-14.
 *    Distributing the final numerator likewise has error <16*sum(abs(up)),
 *    whereas the sign-coherent margin exceeds 128*sum(abs(up)).
 *
 * Retained CPU admission: authenticated indirect-primary-frame-20261109,
 * profile-qualified scene-16/frame/targets: 53567/53567 reconstructed floor
 * prefixes admitted; 64 mesh endpoint witnesses max error 2.97e-6m. This does
 * NOT qualify arbitrary live frames, tiny-component patches or GPU execution.
 *
 * Source qualification: WGSL 2026-11-06, sections 15.7.4 and 15.7.5,
 * https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy
 * No nearest-rounding assumption. Tests are CPU evidence, not a proof by
 * sampling, shader compilation, GPU execution, images, or performance evidence.
 */

/** Independent integer-enclosure CPU predicate; object keys match WGSL args. */
export function residentPrefixCertificate(input) {
  if (!input || typeof input !== 'object') return false;
  const { ro, rd, endT, patchOrigin, east, up, south, lo, hi, bodyCenter } = input;
  const scalar = (x, cap) => typeof x === 'number' && Number.isFinite(x)
    && Math.fround(x) === x && Math.abs(x) <= cap
    && (x === 0 || Math.abs(x) >= 2 ** -16);
  const vector = (v, n, cap) => (Array.isArray(v) || v instanceof Float32Array)
    && v.length === n && Array.from(v).every(x => scalar(x, cap));
  if (!vector(ro, 3, 65536) || !vector(patchOrigin, 3, 65536)
    || !vector(rd, 3, 1) || !vector(east, 3, 1) || !vector(up, 3, 1)
    || !vector(south, 3, 1) || !vector(lo, 2, 65536) || !vector(hi, 2, 65536)
    || !vector(bodyCenter, 3, 16777216) || !scalar(endT, 1024) || endT <= 0
    || !lo.every((x, i) => x < hi[i]) || !up.some(x => x !== 0)
    || !bodyCenter.some(x => Math.abs(x) >= 1048576)) return false;

  const time = Math.ceil(endT);
  const positions = Array.from(ro, (x, i) => [
    Math.floor(x) + Math.trunc(Math.min(0, Math.floor(rd[i] * 256) * time) / 256) - 1,
    Math.ceil(x) + Math.trunc(Math.max(0, Math.ceil(rd[i] * 256) * time) / 256) + 1,
  ]);
  for (let i = 0; i < 3; ++i) {
    if (up[i] > 0 && positions[i][0] - Math.ceil(bodyCenter[i]) <= 128) return false;
    if (up[i] < 0 && positions[i][1] - Math.floor(bodyCenter[i]) >= -128) return false;
  }
  const localBox = positions.map(([a, b], i) => [
    a - Math.ceil(patchOrigin[i]), b - Math.floor(patchOrigin[i]),
  ]);
  return [east, south].every((axis, j) => {
    let lower = -4096, upper = 4096;
    for (let i = 0; i < 3; ++i) {
      const [a, b] = localBox[i];
      const c = Math.floor(axis[i] * 256), d = Math.ceil(axis[i] * 256);
      const corners = [a * c, a * d, b * c, b * d];
      lower += Math.min(...corners);
      upper += Math.max(...corners);
    }
    return lower > Math.ceil(lo[j] * 256) && upper < Math.floor(hi[j] * 256);
  });
}

/** Stable, resource-free WGSL. No patch readers, bindings, overrides or globals. */
export function createResidentPrefixCertificateWGSL() {
  return /* wgsl */ `
fn residentPrefixScalar(x: f32, cap: f32) -> bool {
  let bits = bitcast<u32>(x) & 0x7fffffffu;
  // Bit checks reject NaN/Inf/subnormal before any floating-point operation.
  if (bits >= 0x7f800000u || (bits != 0u && bits < 0x37800000u)) { return false; }
  return abs(x) <= cap;
}

fn residentPrefixVector(v: vec3f, cap: f32) -> bool {
  return residentPrefixScalar(v.x, cap) && residentPrefixScalar(v.y, cap)
    && residentPrefixScalar(v.z, cap);
}

fn residentPrefixDotBounds(a: vec3i, b: vec3i, axis: vec3f) -> vec2i {
  let c = vec3i(floor(axis * 256.0));
  let d = vec3i(ceil(axis * 256.0));
  var result = vec2i(-4096, 4096);
  for (var i = 0u; i < 3u; i = i + 1u) {
    let ac = a[i] * c[i];
    let ad = a[i] * d[i];
    let bc = b[i] * c[i];
    let bd = b[i] * d[i];
    result.x += min(min(ac, ad), min(bc, bd));
    result.y += max(max(ac, ad), max(bc, bd));
  }
  return result;
}

fn residentPrefixCertificate(ro: vec3f, rd: vec3f, endT: f32,
    patchOrigin: vec3f, east: vec3f, up: vec3f, south: vec3f,
    lo: vec2f, hi: vec2f, bodyCenter: vec3f) -> bool {
  if (!residentPrefixVector(ro, 65536.0) || !residentPrefixVector(patchOrigin, 65536.0)
      || !residentPrefixVector(rd, 1.0) || !residentPrefixVector(east, 1.0)
      || !residentPrefixVector(up, 1.0) || !residentPrefixVector(south, 1.0)
      || !residentPrefixVector(bodyCenter, 16777216.0)
      || !residentPrefixScalar(endT, 1024.0)
      || !residentPrefixScalar(lo.x, 65536.0) || !residentPrefixScalar(lo.y, 65536.0)
      || !residentPrefixScalar(hi.x, 65536.0) || !residentPrefixScalar(hi.y, 65536.0)) {
    return false;
  }
  if (endT <= 0.0 || any(lo >= hi) || all(up == vec3f(0.0))
      || all(abs(bodyCenter) < vec3f(1048576.0))) { return false; }
  let time = i32(ceil(endT));
  let dirLo = vec3i(floor(rd * 256.0));
  let dirHi = vec3i(ceil(rd * 256.0));
  let a = vec3i(floor(ro)) + min(vec3i(0), dirLo * time) / 256 - vec3i(1);
  let b = vec3i(ceil(ro)) + max(vec3i(0), dirHi * time) / 256 + vec3i(1);
  let radialLo = a - vec3i(ceil(bodyCenter));
  let radialHi = b - vec3i(floor(bodyCenter));
  for (var i = 0u; i < 3u; i = i + 1u) {
    if (up[i] > 0.0 && radialLo[i] <= 128) { return false; }
    if (up[i] < 0.0 && radialHi[i] >= -128) { return false; }
  }
  let localLo = a - vec3i(ceil(patchOrigin));
  let localHi = b - vec3i(floor(patchOrigin));
  let x = residentPrefixDotBounds(localLo, localHi, east);
  let z = residentPrefixDotBounds(localLo, localHi, south);
  let limitLo = vec2i(ceil(lo * 256.0));
  let limitHi = vec2i(floor(hi * 256.0));
  return x.x > limitLo.x && x.y < limitHi.x && z.x > limitLo.y && z.y < limitHi.y;
}
`;
}
