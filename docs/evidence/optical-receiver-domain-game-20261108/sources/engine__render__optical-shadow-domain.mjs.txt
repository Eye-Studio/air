const vector = v => Array.isArray(v) && v.length === 3
  && [0, 1, 2].every(i => Object.hasOwn(v, i) && Number.isFinite(v[i]));
const valid = b => b && vector(b.min) && vector(b.max) && b.min.every((v, i) => v <= b.max[i]);

function support(b, n) {
  let lo = 0, hi = 0, scale = 0;
  for (let i = 0; i < 3; i++) {
    const a = n[i] * b.min[i], z = n[i] * b.max[i];
    lo += Math.min(a, z); hi += Math.max(a, z);
    scale += Math.abs(n[i]) * Math.max(Math.abs(b.min[i]), Math.abs(b.max[i]));
  }
  // Products, endpoint sums and the absolute sum are evaluated in JS binary64.
  // Slack dominates their rounding bounds, including gradual-underflow events;
  // a strict gap smaller than this uncertainty deliberately remains unresolved.
  const slack = 64 * Number.EPSILON * scale + 64 * Number.MIN_VALUE;
  const lower = lo - slack, upper = hi + slack;
  return [lo, hi, scale, slack, lower, upper].every(Number.isFinite) ? [lower, upper] : null;
}

/** Sufficient CPU geometric exclusion only, not rendered shadow/GPU acceptance.
 * For ordered finite AABBs in one coordinate frame, the light-to-finite-receiver
 * segments are contained in conv(light,receiver). A separating projection can
 * exclude a caster; false means unresolved, not proof that a shadow exists.
 * Tests axes then at most 48 projected corner-pair perpendicular directions;
 * this is NOT a complete 3D hull/SAT solver. Inputs are neither mutated nor held. */
export function isOutsideLightReceiverDomainHull(caster, light, receiverAabb) {
  if (!valid(caster) || !valid(light) || !valid(receiverAabb)) return false;
  const separated = n => {
    const c = support(caster, n), l = support(light, n), r = support(receiverAabb, n);
    if (!c || !l || !r) return null;
    return c[1] < Math.min(l[0], r[0]) || c[0] > Math.max(l[1], r[1]);
  };
  for (let axis = 0; axis < 3; axis++) {
    const n = [0, 0, 0]; n[axis] = 1;
    const result = separated(n);
    if (result !== false) return result === true;
  }
  for (const [x, y] of [[0, 1], [0, 2], [1, 2]]) {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const dx = (b & 2 ? receiverAabb.max[x] : receiverAabb.min[x]) - (a & 2 ? light.max[x] : light.min[x]);
      const dy = (b & 1 ? receiverAabb.max[y] : receiverAabb.min[y]) - (a & 1 ? light.max[y] : light.min[y]);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      const scale = Math.max(Math.abs(dx), Math.abs(dy));
      if (scale === 0) continue;
      // Direction need not be an exact geometric normal: ANY finite direction
      // is safe when the actual interval supports strictly separate.
      const n = [0, 0, 0]; n[x] = -dy / scale; n[y] = dx / scale;
      const result = separated(n);
      if (result !== false) return result === true;
    }
  }
  return false;
}
