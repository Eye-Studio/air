const denseFinite3 = v => Array.isArray(v) && v.length === 3
  && [0, 1, 2].every(i => Object.hasOwn(v, i) && Number.isFinite(v[i]));
const validBox = b => b && denseFinite3(b.min) && denseFinite3(b.max)
  && b.min.every((v, i) => v <= b.max[i]);

function heightInterval(b, plane) {
  let lo = plane.constant, hi = plane.constant, scale = Math.abs(plane.constant);
  for (let i = 0; i < 3; i++) {
    const n = plane.normal[i], a = n * b.min[i], z = n * b.max[i];
    lo += Math.min(a, z); hi += Math.max(a, z);
    scale += Math.abs(n) * Math.max(Math.abs(b.min[i]), Math.abs(b.max[i]));
  }
  // Three products and three additions per endpoint (translation first).
  // 64*epsilon exceeds their gamma bound and error in the computed absolute
  // sum; additive slack also covers gradual-underflow events. This deliberately
  // gives up near a boundary. It is a JS binary64 bound, not a WGSL certificate.
  const slack = 64 * Number.EPSILON * scale + 64 * Number.MIN_VALUE;
  const lower = lo - slack, upper = hi + slack;
  return [lo, hi, scale, slack, lower, upper].every(Number.isFinite) ? [lower, upper] : null;
}

/** Caller geometry: ordered finite AABBs and finite normalized plane
 * h(p)=dot(normal,p)+constant, all in one coordinate frame. Malformed/overflowing
 * inputs fail closed. True proves only height separation: every segment from
 * an emitter point to ANY point of this plane stays in hull(0, emitter heights).
 * False is unresolved, never proof of occlusion or a rendered-shadow result. */
export function isOutsideLightReceiverHeightHull(caster, light, plane) {
  if (!validBox(caster) || !validBox(light) || !denseFinite3(plane?.normal)
      || !Number.isFinite(plane.constant) || Math.abs(Math.hypot(...plane.normal) - 1) > 1e-6) return false;
  const c = heightInterval(caster, plane), l = heightInterval(light, plane);
  if (!c || !l) return false;
  return c[1] < Math.min(0, l[0]) || c[0] > Math.max(0, l[1]);
}
