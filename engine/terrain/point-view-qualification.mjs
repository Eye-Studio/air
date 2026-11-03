import { boundPointFrameRayBundle, pointFrameIntervalArithmetic as arithmetic } from './point-frame-segment.mjs';
import { pointFieldFrameCoordinate } from './point-height-field.mjs';
import { preparePointSourceBounds } from './point-source-bounds.mjs';
import { boundPrimaryCameraDirections } from './primary-ray-envelope.mjs';
import { packPointViewPlanPacket } from './point-view-plan-packet.mjs';
export { boundPrimaryCameraDirections } from './primary-ray-envelope.mjs';

const { add, subtract, multiply, divide, square, sqrt } = arithmetic;
const fixed = n => [n, n];
const dot = (a, b) => a.reduce((sum, v, i) => add(sum, multiply(v, b[i])), fixed(0));
const finiteVector = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
export const POINT_VIEW_RAY_SIGNATURE_WORDS = Object.freeze([0, 1, 2, 4, 5, 6, 7, 56, 57, 58, 59, 72, 73, 74, 76, 77, 78, 80, 81, 82, 89, 119]);
const raySignatureWords = POINT_VIEW_RAY_SIGNATURE_WORDS;
function freezeTree(value) {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freezeTree(child); Object.freeze(value); }
  return value;
}

/** Continuous v3 preparation model. A candidate still requires the matching
 * source/view and actual GPU ray/field checks before a depth is consumed. */
function createPreparedPointViewQualifier({ frame: input, samples, radius, camera, version = 3,
  subdivisions = 8, minimumDecrease = 1e-4, maxVisitedBlocks = 65536 } = {}, index, allBounds) {
  if (version !== 3) throw Error('Point view qualifier requires pure v3');
  if (!(input instanceof Float32Array) || input.length !== 32 || !input.every(Number.isFinite)
    || !(input.buffer instanceof ArrayBuffer) || input[3] !== radius
    || input[28] !== 1 || input[29] !== 3855 || !Number.isFinite(radius) || radius < 100000
    || !finiteVector(camera?.position) || !finiteVector(camera?.up) || !Number.isFinite(camera?.height)
    || !Number.isInteger(subdivisions) || subdivisions < 1 || subdivisions > 64
    || !Number.isFinite(minimumDecrease) || minimumDecrease <= 0
    || !Number.isSafeInteger(maxVisitedBlocks) || maxVisitedBlocks < 1 || maxVisitedBlocks > 65536) throw Error('Point view source/frame/camera contract');
  const frame = new Float32Array(input), width = frame[7], height = frame[11], blend = frame[15];
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
    || !(blend >= 1 && blend < Math.min(width, height) / 2)
    || !(frame[18] > 0 && frame[19] < 0) || Math.abs(Math.hypot(...camera.up) - 1) > 1e-5)
    throw Error('Point view point grid/radial basis');
  const cameraPosition = camera.position.slice(), up = camera.up.slice(), cameraHeight = camera.height;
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
    // Every prefix starts at the same camera. Splitting directions cannot
    // repair an origin outside the pure point core or below its surface.
    if (!(initialField > .1)) return { ...fallback('camera-not-outside-pure-point'), subdivide: false };
    const directions = directionBounds.map(a => a.slice()), rate = dot(directions, up.map(fixed));
    if (!(rate[1] < -minimumDecrease)) return { ...fallback('not-inward-ray-bundle'),
      // The lower bound proves ALL directions fail this method's inward
      // requirement. Mixed bundles must still split to recover inward rays.
      subdivide: rate[0] < -minimumDecrease };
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

/** One owned source/index per immutable generation. Views own only their frame
 * and camera metadata, not another height array or source-index construction. */
export function preparePointViewSource({ frame: input, samples, generation, version = 3,
  maxBytes = 8 * 1024 * 1024, maxActiveViews = 3 } = {}) {
  if (version !== 3 || !(input instanceof Float32Array) || input.length !== 32
    || !(input.buffer instanceof ArrayBuffer) || !input.every(Number.isFinite)
    || !(samples instanceof Float32Array) || !(samples.buffer instanceof ArrayBuffer)
    || typeof generation !== 'string' || !generation.trim() || generation.length > 256 || /[\x00-\x1f]/.test(generation)
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 64 * 1024 * 1024
    || !Number.isInteger(maxActiveViews) || maxActiveViews < 1 || maxActiveViews > 8)
    throw Error('Point view prepared source contract');
  const template = new Float32Array(input), width = template[7], height = template[11];
  const expectedIndexBytes = Math.ceil((width - 1) / 8) * Math.ceil((height - 1) / 8) * 6 * 8;
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
    || samples.length !== width * height || samples.byteLength + expectedIndexBytes + template.byteLength > maxBytes)
    throw Error('Point view source extent/budget');
  boundPointFrameRayBundle({ frame: template, origin: { x: 0, y: 0, z: 0 },
    directionBounds: [[0, 0], [0, 0], [0, 0]], tRange: [0, 0] });
  let owned = new Float32Array(samples);
  let index = preparePointSourceBounds(owned, width, height, { maxBytes: maxBytes - owned.byteLength - template.byteLength });
  const allBounds = index.query({ x0: 0, y0: 0, x1: width - 1, y1: height - 1 });
  const indexBytes = index.byteLength, byteLength = owned.byteLength + indexBytes + template.byteLength;
  let closed = false, createdViews = 0;
  const views = new Set();
  const prepared = new WeakMap();
  function createView({ frame = template, ...options } = {}) {
    if (closed) throw Error('Point view prepared source closed');
    if (views.size >= maxActiveViews) throw Error('Point view active-view budget');
    if (!(frame instanceof Float32Array) || frame.length !== 32 || !(frame.buffer instanceof ArrayBuffer)
      || !frame.every(Number.isFinite) || frame.some((value, i) => i >= 3 && !Object.is(value, template[i])))
      throw Error('Point view source frame identity changed');
    let model = createPreparedPointViewQualifier({ ...options, frame, samples: owned, version }, index, allBounds);
    let viewClosed = false;
    const view = Object.freeze({ generation, byteLength: indexBytes, sourceByteLength: byteLength,
      sourceHeight: Object.freeze(model.sourceHeight.slice()),
      inspect(request) {
        if (closed || viewClosed) throw Error('Point view prepared view closed');
        return model.inspect(request);
      },
      close() { if (viewClosed) return; viewClosed = true; model = null; views.delete(view); },
    });
    views.add(view); createdViews++; return view;
  }
  function prepareView({ frame = template, uniforms, modelOptions = {}, plannerOptions = {} } = {}) {
    if (closed) throw Error('Point view prepared source closed');
    if ((!Array.isArray(uniforms) && !(uniforms instanceof Float32Array)) || uniforms.length !== 124)
      throw Error('Point view submitted uniforms');
    const values = Array.from(new Float32Array(uniforms));
    if (!values.every(Number.isFinite)) throw Error('Point view finite submitted uniforms');
    const relative = values.slice(4, 7).map((v, i) => v - values[56 + i]), length = Math.hypot(...relative);
    if (!(length > 0)) throw Error('Point view body radial basis');
    const view = createView({ ...modelOptions, frame, radius: values[89],
      camera: { position: values.slice(4, 7), up: relative.map(v => v / length), height: values[59] } });
    try {
      const plan = freezeTree(planPointViewQualification(view, values, plannerOptions));
      const record = Object.freeze({ generation, plan, close: view.close,
        sourceFrame: Object.freeze(Array.from(frame)), raySignature: Object.freeze(raySignatureWords.map(i => values[i])) });
      prepared.set(record, view); return record;
    } catch (error) { view.close(); throw error; }
  }
  function matchesPrepared(record, { generation: currentGeneration, frame, uniforms } = {}) {
    const view = record && prepared.get(record);
    if (closed || !view || !views.has(view) || currentGeneration !== generation
      || !(frame instanceof Float32Array) || frame.length !== 32 || !uniforms || uniforms.length !== 124
      || frame.some((v, i) => !Object.is(v, record.sourceFrame[i]))
      || !record.plan.coveragePhases.includes(uniforms[107])) return false;
    return raySignatureWords.every((word, i) => Number.isFinite(uniforms[word])
      && Object.is(Math.fround(uniforms[word]), record.raySignature[i]));
  }
  return Object.freeze({ generation, byteLength, indexBytes, createView, prepareView, matchesPrepared,
    packPrepared(record, inputs) {
      if (!matchesPrepared(record, inputs)) return null;
      return packPointViewPlanPacket(record.plan);
    },
    status() { return { generation, closed, indexBuilds: 1, createdViews, activeViews: views.size, byteLength }; },
    close() { if (closed) return; closed = true; for (const view of views) view.close(); owned = null; index = null; },
  });
}

/** Convenience one-shot owner. Repeated moving views must use the prepared
 * source API above so the index is not rebuilt at animation-frame frequency. */
export function createPointViewQualifier(options = {}) {
  if (options.version !== undefined && options.version !== 3) throw Error('Point view qualifier requires pure v3');
  const source = preparePointViewSource({ frame: options.frame, samples: options.samples,
    generation: 'one-shot-point-view', maxBytes: options.maxBytes });
  const view = source.createView(options);
  return Object.freeze({ inspect: view.inspect, byteLength: view.byteLength, sourceHeight: view.sourceHeight, close: source.close });
}

/** Bounded preparation, not an executable admission mask. Unknown leaves stay
 * explicit. No camera-motion reuse or automatic runtime publication implied. */
export function planPointViewQualification(owner, uniforms, { maxLeaves = 64, maxDepth = 3, padding = 0, coveragePhases = [0] } = {}) {
  if (typeof owner?.inspect !== 'function' || !Number.isInteger(maxLeaves) || maxLeaves < 1 || maxLeaves > 256
    || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 4) throw Error('Point view planner budget');
  const first = { x0: 0, y0: 0, x1: uniforms?.[0], y1: uniforms?.[1] };
  // Validate even when a supplied owner might otherwise accept invalid data.
  boundPrimaryCameraDirections(uniforms, first, { padding, coveragePhases });
  const pending = [{ rectangle: first, depth: 0 }], leaves = [];
  let inspections = 0, qualifiedPixels = 0;
  while (pending.length) {
    const item = pending.pop(), r = item.rectangle;
    const directionBounds = boundPrimaryCameraDirections(uniforms, r, { padding, coveragePhases });
    const result = directionBounds ? owner.inspect({ directionBounds }) : { status: 'fallback', reason: 'camera-cone-uncertain' }; inspections++;
    if (result.status !== 'continuous-ray-bundle-candidate' && result.subdivide !== false && item.depth < maxDepth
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
    totalPixels: uniforms[0] * uniforms[1], padding, maxLeaves, maxDepth, coveragePhases: coveragePhases.slice() };
}
