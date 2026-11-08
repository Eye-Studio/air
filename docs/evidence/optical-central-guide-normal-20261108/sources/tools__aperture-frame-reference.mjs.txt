import { cameraRay } from './dof-occlusion-reference.mjs';

export const opticalFrameScene = Object.freeze({ width: 96, height: 64,
  apertureDiameter: 1.5, focusDistance: 4, fovScale: Math.tan(Math.PI / 6),
  floor: { min: [-6, -.65, -2], max: [6, -.55, 10] },
  spheres: [
    { center: [-.27, -.24, 1.55], radius: .31, color: [.75, .14, .08] },
    { center: [.32, -.09, 2.25], radius: .46, color: [.06, .65, .55] },
    { center: [-1.5, -.2, 4.1], radius: .35, color: [.12, .2, .8] },
  ] });

// Independent reference distribution, not the runtime quartet sampler.
export function referenceLensPoints(count) {
  if (!Number.isInteger(count) || count < 1 || count > 4096) throw RangeError('Reference sample count');
  return Array.from({ length: count }, (_, i) => {
    const radius = Math.sqrt((i + .5) / count), angle = i * Math.PI * (3 - Math.sqrt(5)) + .37;
    return [Math.fround(radius * Math.cos(angle)), Math.fround(radius * Math.sin(angle))];
  });
}

export function cpuLensDirections(lens, config = opticalFrameScene) {
  const result = new Float32Array(config.width * config.height * 4);
  for (let y = 0; y < config.height; y++) for (let x = 0; x < config.width; x++)
    result.set(cameraRay(x, y, lens, config).direction, (y * config.width + x) * 4);
  return result;
}

export function geometricHit(x, y, lens, config = opticalFrameScene) {
  const { origin, direction } = cameraRay(x, y, lens, config);
  let nearest = Infinity, object = -1;
  for (const [id, sphere] of config.spheres.entries()) {
    const v = origin.map((n, i) => n - sphere.center[i]);
    const b = v.reduce((n, e, i) => n + e * direction[i], 0);
    const c = v.reduce((n, e) => n + e * e, 0) - sphere.radius ** 2, discriminant = b * b - c;
    if (discriminant < 0) continue;
    const root = Math.sqrt(discriminant), t = -b - root > .001 ? -b - root : -b + root;
    if (t > .001 && t < nearest) { nearest = t; object = id; }
  }
  let near = -Infinity, far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(direction[i]) < 1e-12) {
      if (origin[i] < config.floor.min[i] || origin[i] > config.floor.max[i]) { near = Infinity; break; }
    } else {
      const a = (config.floor.min[i] - origin[i]) / direction[i];
      const b = (config.floor.max[i] - origin[i]) / direction[i];
      near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
    }
  }
  const floorT = near > .001 ? near : far;
  if (near <= far && floorT > .001 && floorT < nearest) { nearest = floorT; object = config.spheres.length; }
  return { object, distance: Number.isFinite(nearest) ? nearest : -1 };
}

export function imageError(actual, reference) {
  if (actual.length !== reference.length || actual.length % 4) throw RangeError('RGBA image shape');
  const errors = [];
  for (let i = 0; i < actual.length; i++) if (i % 4 !== 3) {
    if (!Number.isFinite(actual[i]) || !Number.isFinite(reference[i])) throw RangeError('Nonfinite HDR');
    errors.push(Math.abs(actual[i] - reference[i]));
  }
  errors.sort((a, b) => a - b);
  return { mean: errors.reduce((a, b) => a + b, 0) / errors.length,
    p99: errors[Math.floor((errors.length - 1) * .99)], maximum: errors.at(-1) };
}
