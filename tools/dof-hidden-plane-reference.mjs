import { cameraRay, scene } from './dof-occlusion-reference.mjs';

// CDF of the x coordinate of a uniform unit-disc aperture, not a Gaussian blur.
export function discCdf(x) {
  if (!Number.isFinite(x)) {
    if (x === -Infinity) return 0;
    if (x === Infinity) return 1;
    throw RangeError('Invalid disc cutoff');
  }
  if (x <= -1) return 0;
  if (x >= 1) return 1;
  return .5 + (Math.asin(x) + x * Math.sqrt(1 - x * x)) / Math.PI;
}

// Black foreground half-plane x>=0; rear is green at x<0, red OR blue at x>=0.
// Changing only the hidden rear patch leaves every pinhole color/depth identical.
export function hiddenPlanePixel(x, y, config = scene) {
  const z1 = 1.5, z2 = 3, radius = config.apertureDiameter / 2;
  if (!(radius > 0)) throw RangeError('This diagnostic needs a finite aperture');
  const { direction: d } = cameraRay(x, y, [0, 0], config);
  const focusZ = config.focusDistance * d[2], slope = d[0] / d[2];
  // The fixture deliberately restricts both planes to the near-focus side.
  if (!(z1 < z2 && z2 < focusZ)) throw RangeError('Planes must precede actual spherical focus Z');
  const cutoff = z => -z * slope / ((1 - z / focusZ) * radius);
  const frontCut = cutoff(z1), rearCut = cutoff(z2);
  const rearVisible = discCdf(frontCut);
  const green = discCdf(Math.min(frontCut, rearCut));
  const hidden = Math.max(0, rearVisible - green);
  return { depth: (slope >= 0 ? z1 : z2) / d[2],
    sharp: slope >= 0 ? [0, 0, 0, 1] : [0, 1, 0, 1],
    redWorld: [hidden, green, 0, 1], blueWorld: [0, green, hidden, 1],
    rearVisible, hidden, frontCut, rearCut };
}

export function buildHiddenPlanePair(config = scene) {
  const n = config.width * config.height;
  const color = new Float32Array(n * 4), depth = new Float32Array(n * 4);
  const redWorld = new Float32Array(n * 4), blueWorld = new Float32Array(n * 4);
  let maximumHidden = 0, exposedPixels = 0;
  for (let y = 0; y < config.height; y++) for (let x = 0; x < config.width; x++) {
    const p = (y * config.width + x) * 4, h = hiddenPlanePixel(x, y, config);
    color.set(h.sharp, p); depth[p + 3] = h.depth;
    redWorld.set(h.redWorld, p); blueWorld.set(h.blueWorld, p);
    maximumHidden = Math.max(maximumHidden, h.hidden);
    if (h.hidden > .01) exposedPixels++;
  }
  return { color, depth, redWorld, blueWorld, maximumHidden, exposedPixels,
    unavoidableMaximumChannelError: maximumHidden / 2 };
}
