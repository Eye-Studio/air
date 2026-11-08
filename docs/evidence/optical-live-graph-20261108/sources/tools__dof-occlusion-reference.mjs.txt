// Independent geometric thin-lens oracle. No screen-space blur or hidden-fill reuse.
export const scene = Object.freeze({ width: 192, height: 128, apertureDiameter: .5,
  focusDistance: 4, fovScale: Math.tan(Math.PI / 6),
  spheres: [
    { center: [-.27, -.05, 1.55], radius: .31, color: [.75, .14, .08] },
    { center: [.32, .02, 2.25], radius: .46, color: [.06, .65, .55] },
    { center: [-.8, .9, 4.1], radius: .35, color: [.12, .2, .8] },
  ] });
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
const sun = unit([-1, 2, -1]);

export function cameraRay(x, y, lens, config = scene) {
  const direction = unit([(x + .5 - config.width / 2) / config.height * config.fovScale,
    -(y + .5 - config.height / 2) / config.height * config.fovScale, 1]);
  const origin = [lens[0] * config.apertureDiameter / 2, lens[1] * config.apertureDiameter / 2, 0];
  // Match the engine's documented spherical focus-distance convention.
  return { origin, direction: unit(direction.map((v, i) => v * config.focusDistance - origin[i])) };
}

export function traceRay(origin, direction, config = scene) {
  let distance = Infinity, normal, color, object = -1;
  for (const [id, sphere] of config.spheres.entries()) {
    const oc = origin.map((v, i) => v - sphere.center[i]);
    const b = dot(oc, direction), c = dot(oc, oc) - sphere.radius ** 2, d = b * b - c;
    if (d < 0) continue;
    const root = Math.sqrt(d), first = -b - root, t = first > 0 ? first : -b + root;
    if (!(t > 0 && t < distance)) continue;
    distance = t; object = id; color = sphere.color;
    normal = origin.map((v, i) => (v + t * direction[i] - sphere.center[i]) / sphere.radius);
  }
  const floor = (-.55 - origin[1]) / direction[1];
  if (floor > 0 && floor < distance) {
    distance = floor; normal = [0, 1, 0]; color = [.48, .36, .18]; object = config.spheres.length;
  }
  if (!Number.isFinite(distance)) return { color: [.13, .21, .31], distance: -1, object: -1 };
  const p = origin.map((v, i) => v + distance * direction[i] + normal[i] * 1e-5);
  let occluded = false;
  for (const sphere of config.spheres) {
    const oc = p.map((v, i) => v - sphere.center[i]);
    const b = dot(oc, sun), c = dot(oc, oc) - sphere.radius ** 2;
    if (b < 0 && b * b > c) { occluded = true; break; }
  }
  const light = .2 + (occluded ? 0 : .8 * Math.max(0, dot(normal, sun)));
  return { color: color.map(v => v * light), distance, object };
}

export function renderReference({ config = scene, samples = 256 } = {}) {
  if (!Number.isInteger(samples) || samples < 1 || samples > 4096) throw RangeError('Invalid aperture samples');
  const pixels = config.width * config.height;
  const sharp = new Float32Array(pixels * 4), depth = new Float32Array(pixels * 4);
  const reference = new Float32Array(pixels * 4), objects = new Int8Array(pixels);
  const aperture = Array.from({ length: samples }, (_, i) => {
    const r = Math.sqrt((i + .5) / samples), a = i * Math.PI * (3 - Math.sqrt(5));
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  for (let y = 0; y < config.height; y++) for (let x = 0; x < config.width; x++) {
    const i = y * config.width + x, ray = cameraRay(x, y, [0, 0], config);
    const hit = traceRay(ray.origin, ray.direction, config);
    sharp.set([...hit.color, 1], i * 4); depth[i * 4 + 3] = hit.distance; objects[i] = hit.object;
    for (const lens of aperture) {
      const r = cameraRay(x, y, lens, config), h = traceRay(r.origin, r.direction, config);
      for (let c = 0; c < 3; c++) reference[i * 4 + c] += h.color[c] / samples;
    }
    reference[i * 4 + 3] = 1;
  }
  return { sharp, depth, reference, objects };
}
