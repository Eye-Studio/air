const finiteVector = (v, name) => {
  if (!Array.isArray(v) || v.length !== 3 || !Array.from(v).every(Number.isFinite))
    throw TypeError(`${name} must contain three finite numbers`);
};

/** CPU routing for an explicitly authored oriented domain in QUERY coordinates.
 * It partitions a finite segment, not the planet, and does not certify that a
 * triangle snapshot equals scalar terrain inside the domain. Boundary points
 * intentionally belong to both neighbours; consumers must merge nearest hits.
 */
export function partitionStaticSurfaceRay({ origin, direction, minimum, maximum, domain } = {}) {
  finiteVector(origin, 'origin'); finiteVector(direction, 'direction');
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum < 0 || maximum <= minimum
    || Math.abs(Math.hypot(...direction) - 1) > 1e-6) throw RangeError('Finite normalized ray segment required');
  const { center, axes, halfExtents } = domain ?? {};
  finiteVector(center, 'domain center'); finiteVector(halfExtents, 'domain half extents');
  if (halfExtents.some(v => v <= 0) || !Array.isArray(axes) || axes.length !== 3)
    throw RangeError('Positive oriented domain required');
  axes.forEach((a, i) => finiteVector(a, `domain axis ${i}`));
  for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++) {
    const dot = axes[i].reduce((s, v, k) => s + v * axes[j][k], 0);
    if (Math.abs(dot - (i === j ? 1 : 0)) > 1e-8) throw RangeError('Orthonormal domain required');
  }
  const whole = () => ({ inside: null, outside: [[minimum, maximum]], tangent: false,
    scalarReplacementCertified: false });
  let enter = minimum, exit = maximum;
  for (let i = 0; i < 3; i++) {
    const o = axes[i].reduce((s, v, k) => s + v * (origin[k] - center[k]), 0);
    const d = axes[i].reduce((s, v, k) => s + v * direction[k], 0);
    if (!Number.isFinite(o) || !Number.isFinite(d)) throw RangeError('Domain transform overflow');
    if (d === 0) { if (Math.abs(o) > halfExtents[i]) return whole(); continue; }
    const a = (-halfExtents[i] - o) / d, b = (halfExtents[i] - o) / d;
    enter = Math.max(enter, Math.min(a, b)); exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return whole();
  }
  if (enter === exit) return { ...whole(), tangent: true };
  const outside = [];
  if (minimum < enter) outside.push([minimum, enter]);
  if (exit < maximum) outside.push([exit, maximum]);
  return { inside: [enter, exit], outside, tangent: false, scalarReplacementCertified: false };
}
