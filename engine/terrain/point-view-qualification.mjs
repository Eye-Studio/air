import { boundPointFrameRayBundle, pointFrameIntervalArithmetic as arithmetic } from './point-frame-segment.mjs';
import { pointFieldFrameCoordinate } from './point-height-field.mjs';
import { preparePointSourceBounds } from './point-source-bounds.mjs';

const { add, subtract, multiply, divide, square, sqrt } = arithmetic;
const fixed = n => [n, n];
const dot = (a, b) => a.reduce((sum, v, i) => add(sum, multiply(v, b[i])), fixed(0));
const normalize = a => { const n = Math.hypot(...a); if (!(n > 0)) throw Error('Point view basis'); return a.map(v => v / n); };
const finiteVector = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);

/** Continuous camera-coefficient enclosure. Padding is explicit caller policy,
 * NOT a proved bound on WGSL tan/normalize/FMA implementation error. */
export function boundPrimaryCameraDirections(uniforms, rectangle, { padding = 0 } = {}) {
  if (!Array.isArray(uniforms) || uniforms.length !== 124 || !uniforms.every(Number.isFinite)
    || ![uniforms[0], uniforms[1]].every(n => Number.isSafeInteger(n) && n > 0 && n <= 32768)
    || !(uniforms[7] > 0 && uniforms[7] < 180) || uniforms[2] !== 0 || uniforms[107] !== 0
    || !Number.isFinite(padding) || padding < 0 || padding > 1e-3) throw Error('Point view mono unjittered camera');
  const { x0, y0, x1, y1 } = rectangle ?? {};
  if (![x0, y0, x1, y1].every(Number.isInteger) || x0 < 0 || y0 < 0 || x1 > uniforms[0]
    || y1 > uniforms[1] || x1 <= x0 || y1 <= y0) throw Error('Point view pixel rectangle');
  const forward = normalize(uniforms.slice(72, 75)), right = normalize(uniforms.slice(76, 79)), up = normalize(uniforms.slice(80, 83));
  if ([[forward, right], [forward, up], [right, up]].some(([a, b]) => Math.abs(a.reduce((sum, v, i) => sum + v * b[i], 0)) > 1e-4))
    throw Error('Point view orthogonal camera basis');
  const uvX = divide(subtract([x0 + .5, x1 - .5], fixed(uniforms[0] / 2)), fixed(uniforms[1]));
  const uvY = divide(subtract(fixed(uniforms[1] / 2), [y0 + .5, y1 - .5]), fixed(uniforms[1]));
  const scale = fixed(Math.tan(uniforms[7] * Math.PI / 360));
  const raw = forward.map((v, i) => add(fixed(v), add(multiply(uvX, fixed(right[i] * scale[0])), multiply(uvY, fixed(up[i] * scale[0])))));
  const norm2 = raw.reduce((sum, v) => add(sum, square(v)), fixed(0));
  if (!(norm2[0] > 1e-20)) return null;
  const norm = sqrt(norm2);
  return raw.map(v => { const range = divide(v, norm); return [range[0] - padding, range[1] + padding]; });
}

/** Preparation-only continuous v3 model. No runtime imports/admission: the
 * supplied ray-direction intervals still need an actual GPU enclosure gate. */
export function createPointViewQualifier({ frame: input, samples, radius, camera, version = 3,
  subdivisions = 8, minimumDecrease = 1e-4, maxBytes = 8 * 1024 * 1024, maxVisitedBlocks = 65536 } = {}) {
  if (version !== 3) throw Error('Point view qualifier requires pure v3');
  if (!(input instanceof Float32Array) || input.length !== 32 || !input.every(Number.isFinite)
    || !(input.buffer instanceof ArrayBuffer) || input[3] !== radius
    || input[28] !== 1 || input[29] !== 3855 || !Number.isFinite(radius) || radius < 100000
    || !finiteVector(camera?.position) || !finiteVector(camera?.up) || !Number.isFinite(camera?.height)
    || !Number.isInteger(subdivisions) || subdivisions < 1 || subdivisions > 64
    || !Number.isFinite(minimumDecrease) || minimumDecrease <= 0
    || !Number.isSafeInteger(maxVisitedBlocks) || maxVisitedBlocks < 1 || maxVisitedBlocks > 65536) throw Error('Point view source/frame/camera contract');
  const frame = input.slice(), width = frame[7], height = frame[11], blend = frame[15];
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
    || !(blend >= 1 && blend < Math.min(width, height) / 2)
    || !(frame[18] > 0 && frame[19] < 0) || Math.abs(Math.hypot(...camera.up) - 1) > 1e-5)
    throw Error('Point view point grid/radial basis');
  const index = preparePointSourceBounds(samples, width, height, { maxBytes });
  const cameraPosition = camera.position.slice(), up = camera.up.slice(), cameraHeight = camera.height;
  const allBounds = index.query({ x0: 0, y0: 0, x1: width - 1, y1: height - 1 });
  // Only this one source read is needed after index preparation; no per-query scan.
  const uv = pointFieldFrameCoordinate(frame, cameraPosition);
  let initialField = null;
  if (uv && uv[0] > blend && uv[1] > blend && uv[0] < width - 1 - blend && uv[1] < height - 1 - blend) {
    const x = Math.floor(uv[0]), y = Math.floor(uv[1]), u = uv[0] - x, v = uv[1] - y;
    const row = yy => samples[yy * width + x] * (1 - u) + samples[yy * width + x + 1] * u;
    initialField = cameraHeight - (row(y) * (1 - v) + row(y + 1) * v);
  }
  function inspect({ directionBounds, maxDistance = 50000 } = {}) {
    const fallback = reason => ({ status: 'fallback', reason });
    if (!Array.isArray(directionBounds) || directionBounds.length !== 3
      || directionBounds.some(a => !Array.isArray(a) || a.length !== 2 || !a.every(Number.isFinite)
        || a[0] > a[1] || Math.max(...a.map(Math.abs)) > 2)
      || !Number.isFinite(maxDistance) || maxDistance <= 0 || maxDistance > 50000) throw Error('Point view direction/distance bounds');
    if (!(initialField > .1)) return fallback('camera-not-outside-pure-point');
    const directions = directionBounds.map(a => a.slice()), rate = dot(directions, up.map(fixed));
    if (!(rate[1] < -minimumDecrease)) return fallback('not-inward-ray-bundle');
    const speeds = directions.map((a, i) => subtract(a, multiply(rate, fixed(up[i]))));
    const speed2 = speeds.reduce((sum, a) => add(sum, square(a)), fixed(0));
    const targetHeight = allBounds.height[0] - 2, radial = radius + cameraHeight;
    const A = rate[1] * rate[1] + speed2[1], B = -radial * rate[1];
    const C = (cameraHeight - targetHeight) * (2 * radius + cameraHeight + targetHeight);
    const discriminant = B * B - A * C;
    if (!(C > 0 && discriminant > 0)) return fallback('no-inward-minimum-shell');
    // Small root of an UPPER radial envelope. Add a metre to remain strictly
    // inside the min-height shell despite scalar construction rounding.
    const end = C / (B + Math.sqrt(discriminant)) + 1;
    if (!(end > .01 && end <= maxDistance && end < B / A
      && radius + cameraHeight + rate[0] * end > 0)) return fallback('prefix-distance-budget');
    let derivativeUpper = -Infinity, derivativeLower = Infinity, visitedBlocks = 0;
    let minimumHeight = Infinity, maximumHeight = -Infinity;
    const witnesses = [];
    for (let i = 0; i < subdivisions; i++) {
      const range = [end * i / subdivisions, end * (i + 1) / subdivisions];
      const bound = boundPointFrameRayBundle({ frame, origin: Object.fromEntries(['x', 'y', 'z'].map((k, j) => [k, cameraPosition[j]])), directionBounds: directions, tRange: range });
      if (!bound) return fallback('projection-uncertain');
      const coordinates = bound.coordinate;
      if (!(coordinates.x[0] > blend && coordinates.y[0] > blend
        && coordinates.x[1] < width - 1 - blend && coordinates.y[1] < height - 1 - blend)) return fallback('prefix-leaves-point-core');
      const source = index.query({ x0: Math.floor(coordinates.x[0]), y0: Math.floor(coordinates.y[0]),
        x1: Math.floor(coordinates.x[1]) + 1, y1: Math.floor(coordinates.y[1]) + 1 });
      visitedBlocks += source.visitedBlocks;
      if (visitedBlocks > maxVisitedBlocks) return fallback('source-query-work-budget');
      minimumHeight = Math.min(minimumHeight, source.height[0]); maximumHeight = Math.max(maximumHeight, source.height[1]);
      const a = add(fixed(radial), multiply(rate, range));
      const norm2 = add(square(a), multiply(square(range), speed2));
      const radialDerivative = divide(add(multiply(a, rate), multiply(range, speed2)), sqrt(norm2));
      const heightDerivative = add(multiply(source.dx, bound.derivative.x), multiply(source.dy, bound.derivative.y));
      const fieldDerivative = subtract(radialDerivative, heightDerivative);
      if (!(fieldDerivative[1] < -minimumDecrease)) return fallback('prefix-not-strictly-decreasing');
      derivativeUpper = Math.max(derivativeUpper, fieldDerivative[1]); derivativeLower = Math.min(derivativeLower, fieldDerivative[0]);
      witnesses.push({ tRange: range, coordinate: coordinates, fieldDerivative });
    }
    if (!(initialField / -derivativeLower > .01)) return fallback('possible-near-self-crossing');
    return { status: 'continuous-ray-bundle-candidate', tRange: [0, end], directionBounds: directions,
      sourceHeight: [minimumHeight, maximumHeight], initialField, derivative: [derivativeLower, derivativeUpper],
      visitedBlocks, witnesses, limitation: 'Continuous stored coefficients only; no GPU rounding, source publication, masks, normals or render admission' };
  }
  return Object.freeze({ inspect, byteLength: index.byteLength, sourceHeight: allBounds.height.slice() });
}

/** Bounded preparation, not an executable admission mask. Unknown leaves stay
 * explicit. No camera-motion reuse or automatic runtime publication implied. */
export function planPointViewQualification(owner, uniforms, { maxLeaves = 64, maxDepth = 3, padding = 0 } = {}) {
  if (typeof owner?.inspect !== 'function' || !Number.isInteger(maxLeaves) || maxLeaves < 1 || maxLeaves > 256
    || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 4) throw Error('Point view planner budget');
  const first = { x0: 0, y0: 0, x1: uniforms?.[0], y1: uniforms?.[1] };
  // Validate even when a supplied owner might otherwise accept invalid data.
  boundPrimaryCameraDirections(uniforms, first, { padding });
  const pending = [{ rectangle: first, depth: 0 }], leaves = [];
  let inspections = 0, qualifiedPixels = 0;
  while (pending.length) {
    const item = pending.pop(), r = item.rectangle;
    const directionBounds = boundPrimaryCameraDirections(uniforms, r, { padding });
    const result = directionBounds ? owner.inspect({ directionBounds }) : { status: 'fallback', reason: 'camera-cone-uncertain' }; inspections++;
    if (result.status !== 'continuous-ray-bundle-candidate' && item.depth < maxDepth
      && r.x1 - r.x0 >= 2 && r.y1 - r.y0 >= 2 && leaves.length + pending.length + 4 <= maxLeaves) {
      const mx = Math.floor((r.x0 + r.x1) / 2), my = Math.floor((r.y0 + r.y1) / 2);
      for (const [x0, x1] of [[r.x0, mx], [mx, r.x1]]) for (const [y0, y1] of [[r.y0, my], [my, r.y1]])
        pending.push({ rectangle: { x0, y0, x1, y1 }, depth: item.depth + 1 });
      continue;
    }
    if (result.status === 'continuous-ray-bundle-candidate') qualifiedPixels += (r.x1 - r.x0) * (r.y1 - r.y0);
    leaves.push({ ...item, directionBounds, result });
  }
  return { scope: 'Continuous point-view preparation only; not GPU admission', leaves, inspections, qualifiedPixels,
    totalPixels: uniforms[0] * uniforms[1], padding, maxLeaves, maxDepth };
}
