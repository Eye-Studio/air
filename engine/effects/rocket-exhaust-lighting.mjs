const clamp = (x) => Math.max(0, Math.min(1, x));
const axes = ['x', 'y', 'z'];

/** Bounded finite emitters, independent of the billboard particle count. */
export function rocketExhaustLights({snapshot, attitude, nozzles, nominalThrustN, bodyRadius}) {
  if (snapshot[13] !== 1 || snapshot[11] <= 0) return [];
  if (!(nominalThrustN > 0) || !(bodyRadius > 0) || !Array.isArray(nozzles) || nozzles.length > 8)
    throw RangeError('Invalid rocket emitter authoring');
  const power = clamp(snapshot[11] / nominalThrustN), extent = Math.sqrt(power);
  const direction = Array.from(snapshot.slice(7, 10), v => -v);
  const length = Math.hypot(...direction);
  if (!Number.isFinite(length) || Math.abs(length - 1) > 1e-5) throw RangeError('Invalid exhaust direction');
  return nozzles.flatMap(nozzle => {
    const p0 = axes.map((axis, i) => snapshot[i + 1] + attitude.right[axis] * nozzle[0]
      + attitude.forward[axis] * nozzle[1] - attitude.up[axis] * nozzle[2]);
    // Stop the luminous segment at the surface; underground jets cannot light the pad.
    const radius = .85 * (.5 + .5 * extent), surface = bodyRadius + .05;
    const r = Math.hypot(...p0), c = (r - surface) * (r + surface);
    if (c <= 0) return [];
    const b = p0.reduce((s, v, i) => s + v * direction[i], 0);
    const discriminant = b * b - c;
    let distance = 14 * extent;
    if (b < 0 && discriminant >= 0) distance = Math.min(distance, c / (-b + Math.sqrt(discriminant)));
    if (distance < .001) return [];
    const p1 = p0.map((v, i) => v + direction[i] * distance);
    // Mean of the existing jet's linear HDR red radiance (5 down to 2).
    return [{p0, p1, radius, emission: 3.5 * power, color: [1, .32, .03]}];
  });
}

/** Existing approximate sky fill, now tied to daylight instead of night emission. */
export function rocketSkyFill(position, sun, frame) {
  if (!frame.enableSun || !frame.enableAtmosphere) return 0;
  const altitudeCosine = position.reduce((s, v, i) => s + v * sun[i], 0) / Math.hypot(...position);
  const t = clamp((altitudeCosine + .1) / .3);
  return clamp(frame.sunIntensity / 36) * clamp(frame.atmosphereDensity ?? 1) * t * t * (3 - 2 * t);
}
