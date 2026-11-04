import { createFineReliefLodGeographicSamplingWGSL } from './fine-relief-lod-sampling.mjs';

/** Analytic one-sided derivatives of the same radial bilinear/blended surface. */
export function createFineReliefLodNormalWGSL(options = {}) {
  const base = createFineReliefLodGeographicSamplingWGSL(options);
  const { storageName = 'globalRelief', prefix = 'fineLod' } = options;
  return base + `
// (height, metres/degree latitude, metres/degree longitude, valid).
fn ${prefix}ParentGradient(ll: vec2f) -> vec4f {
  let w = ${storageName}[2]; let h = ${storageName}[3];
  let longitude = ll.y + 180.0;
  let x = (longitude - 360.0 * floor(longitude / 360.0)) / 360.0 * w - 0.5;
  let rawY = (90.0 - ll.x) / 180.0 * h - 0.5;
  let y = clamp(rawY, 0.0, h - 1.0);
  let ix = i32(floor(x)); let iy = i32(floor(y));
  let fx = x - f32(ix); let fy = y - f32(iy);
  let a = ${prefix}ParentTexel(ix, iy, i32(w), i32(h));
  let b = ${prefix}ParentTexel(ix + 1, iy, i32(w), i32(h));
  let c = ${prefix}ParentTexel(ix, min(iy + 1, i32(h) - 1), i32(w), i32(h));
  let d = ${prefix}ParentTexel(ix + 1, min(iy + 1, i32(h) - 1), i32(w), i32(h));
  if (!${prefix}Finite(a) || !${prefix}Finite(b) || !${prefix}Finite(c) || !${prefix}Finite(d)) { return vec4f(0.0); }
  let rowA = a * (1.0 - fx) + b * fx;
  let rowB = c * (1.0 - fx) + d * fx;
  if (rawY < 0.0) {
    let fade = (rawY + 0.5) * 2.0; let pole = ${storageName}[7];
    return vec4f(pole + (rowA - pole) * fade, (rowA - pole) * (-h / 90.0), (b - a) * w / 360.0 * fade, 1.0);
  }
  if (rawY > h - 1.0) {
    let fade = (h - 0.5 - rawY) * 2.0; let pole = ${storageName}[8];
    return vec4f(pole + (rowA - pole) * fade, (rowA - pole) * (h / 90.0), (b - a) * w / 360.0 * fade, 1.0);
  }
  return vec4f(rowA * (1.0 - fy) + rowB * fy,
    (rowB - rowA) * (-h / 180.0), mix(b - a, d - c, fy) * w / 360.0, 1.0);
}
fn ${prefix}Gradient(ll: vec2f) -> vec4f {
  if (!${prefix}Finite(ll.x) || !${prefix}Finite(ll.y) || abs(ll.x) > 90.0 || abs(ll.y) > 180.0
    || !${prefix}HeaderOk()) { return vec4f(0.0); }
  let parent = ${prefix}ParentGradient(ll);
  if (parent.w == 0.0 || !${prefix}Finite(parent.x) || !${prefix}Finite(parent.y) || !${prefix}Finite(parent.z)) { return vec4f(0.0); }
  var east = ll.y + 180.0 - ${storageName}[11] * 5.0;
  east = east - 360.0 * floor(east / 360.0);
  let coordinate = vec2f(east, 90.0 - ${storageName}[12] * 5.0 - ll.x);
  if (any(coordinate <= vec2f(0.0)) || any(coordinate >= vec2f(10.0))) { return parent; }
  let t = clamp(min(coordinate, vec2f(10.0) - coordinate) / 0.5, vec2f(0.0), vec2f(1.0));
  let weights = t * t * (vec2f(3.0) - 2.0 * t);
  let derivative = 12.0 * t * (vec2f(1.0) - t) * select(vec2f(-1.0), vec2f(1.0), coordinate <= vec2f(5.0));
  let weight = weights.x * weights.y;
  let weightGradient = vec2f(-weights.x * derivative.y, derivative.x * weights.y);
  let size = u32(${storageName}[10]); let descriptor = u32(${storageName}[15]);
  var cell = coordinate * 60.0 + vec2f(0.5); var scale = 60.0;
  if (${storageName}[descriptor + 4u] != 0.0) {
    cell = (cell / 601.0) * f32(size - 1u); scale = 60.0 * f32(size - 1u) / 601.0;
  }
  let ij = min(vec2u(floor(cell)), vec2u(size - 2u)); let f = cell - vec2f(ij);
  let at = u32(${storageName}[9]) + ij.y * size + ij.x;
  let a = ${storageName}[at]; let b = ${storageName}[at + 1u];
  let c = ${storageName}[at + size]; let d = ${storageName}[at + size + 1u];
  if (!${prefix}Finite(a) || !${prefix}Finite(b) || !${prefix}Finite(c) || !${prefix}Finite(d)) { return vec4f(0.0); }
  let rowA = mix(a, b, f.x); let rowB = mix(c, d, f.x);
  let fine = mix(rowA, rowB, f.y);
  let fineGradient = vec2f(-(rowB - rowA), mix(b - a, d - c, f.y)) * scale;
  let height = mix(parent.x, fine, weight);
  let gradient = mix(parent.yz, fineGradient, weight) + (fine - parent.x) * weightGradient;
  if (!${prefix}Finite(height) || !${prefix}Finite(gradient.x) || !${prefix}Finite(gradient.y)) { return vec4f(0.0); }
  return vec4f(height, gradient, 1.0);
}
// Air body frame: north +Y, Greenwich +Z, east +X. Exact poles have no unique chart normal.
fn ${prefix}Normal(ll: vec2f, radius: f32) -> vec4f {
  if (!${prefix}Finite(radius) || radius < 100000.0 || abs(ll.x) >= 90.0) { return vec4f(0.0); }
  let field = ${prefix}Gradient(ll);
  if (field.w == 0.0 || !${prefix}Finite(radius + field.x) || !(radius + field.x > radius * 0.5)) { return vec4f(0.0); }
  let angles = ll * (3.141592653589793 / 180.0);
  let s = sin(angles.x); let c = cos(angles.x);
  if (!(c > 0.0)) { return vec4f(0.0); }
  let east = vec3f(cos(angles.y), 0.0, -sin(angles.y));
  let north = vec3f(-s * sin(angles.y), c, -s * cos(angles.y));
  let up = vec3f(c * sin(angles.y), s, c * cos(angles.y));
  let slopes = field.yz * (180.0 / 3.141592653589793) / (radius + field.x);
  let n = up - north * slopes.x - east * (slopes.y / c);
  let lengthSquared = dot(n, n);
  if (!${prefix}Finite(lengthSquared) || !(lengthSquared > 0.0)) { return vec4f(0.0); }
  return vec4f(n * inverseSqrt(lengthSquared), 1.0);
}
`;
}
