const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function vector(v) {
  if (!Array.isArray(v) || v.length !== 3 || ![0, 1, 2].every(i => Object.hasOwn(v, i) && Number.isFinite(v[i]) && Math.abs(v[i]) <= 1e9))
    throw TypeError('Dense finite local vector required');
  return v.slice();
}
const corners = box => Array.from({ length: 8 }, (_, k) => box.min.map((v, i) => k & (1 << i) ? box.max[i] : v));

/** Physical sampling support for listed opaque AABBs only. Not a history or
 * transport-reactivity mask. Bounds completeness is a caller contract. F64
 * outward slack is not a portable rounded-WGSL certificate. words is a fresh
 * mutable upload snapshot; metadata arrays/rectangles are deeply frozen. */
export function planOpticalGeometryDemand({ camera, bounds } = {}) {
  if (!camera || typeof camera !== 'object' || Array.isArray(camera) || ![-1, 1].includes(camera.ySign))
    throw TypeError('Optical camera with ySign -1 or +1 required');
  const position = vector(camera.position), rawAxes = [vector(camera.right), vector(camera.up), vector(camera.forward)];
  if (rawAxes.some(a => !(Math.hypot(...a) > 0))) throw RangeError('Nonzero camera axes required');
  // Canonical getters normalize independently; never orthogonalize the camera.
  const axes = rawAxes.map(a => { const length = Math.hypot(...a); return a.map(v => v / length); });
  const [right, up, forward] = axes;
  const determinant = dot(right, cross(up, forward));
  const condition = 1 / Math.abs(determinant);
  const dual = [cross(up, forward), cross(forward, right), cross(right, up)]
    .map(axis => axis.map(v => v / determinant));
  const { width, height, fov, apertureDiameter, focusDistance: F } = camera;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 16384) || width * height > 4 * 1024 ** 2
    || !Number.isFinite(fov) || !(fov > 0 && fov < 179) || !Number.isFinite(apertureDiameter)
    || apertureDiameter < 0 || apertureDiameter > 1e9 || !Number.isFinite(F) || !(F > 0) || F > 1e9)
    throw RangeError('Optical geometry camera limits');
  if (!Array.isArray(bounds) || bounds.length > 128 || !Array.from({ length: bounds.length }, (_, i) => Object.hasOwn(bounds, i)).every(Boolean))
    throw RangeError('Dense list of at most 128 explicit bounds required');
  const boxes = bounds.map(b => {
    const min = vector(b?.min), max = vector(b?.max);
    if (min.some((v, i) => v > max[i])) throw RangeError('Ordered AABB required');
    return { min, max };
  });
  const tileWidth = Math.ceil(width / 8), tileHeight = Math.ceil(height / 8);
  const words = new Uint32Array(tileWidth * tileHeight), rects = [], reasons = [];
  let global = false, maxRadius = 0;
  const full = reason => { global = true; if (!reasons.includes(reason)) reasons.push(reason); };
  const r = apertureDiameter / 2, focal = height / Math.tan(fov * Math.PI / 360);
  const epsilon = 128 * Number.EPSILON;
  const rho = r * Math.sqrt(1 + Math.min(1, Math.abs(dot(right, up)) + epsilon)) * (1 + epsilon);
  if (boxes.length && (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-6)) {
    maxRadius = Infinity; full('unsupported-camera-basis');
  }
  if (boxes.length && F <= rho) { maxRadius = Infinity; full('aperture-reaches-focus-sphere'); }
  if (boxes.length && !Number.isFinite(focal)) { maxRadius = Infinity; full('numeric-projection-overflow'); }
  if (!global) for (const b of boxes) {
    const points = corners(b), relative = points.map(p => sub(p, position));
    const coordinates = relative.map(p => dual.map(axis => dot(p, axis)));
    const zs = coordinates.map(p => p[2]);
    const scale = 1 + Math.max(...points.flat().map(Math.abs), ...position.map(Math.abs));
    const slack = epsilon * scale * Math.max(1, condition);
    const zmax = Math.max(...zs) + slack, zmin = Math.min(...zs) - slack;
    if (zmax <= 0) continue;
    if (!(zmin > 0)) { maxRadius = Infinity; full('bounds-cross-camera-plane'); break; }
    const nearest = position.map((v, i) => Math.max(b.min[i] - v, 0, v - b.max[i]));
    const dmin = Math.max(0, Math.hypot(...nearest) - slack), dmax = Math.max(...relative.map(p => Math.hypot(...p))) + slack;
    const difference = Math.max(Math.abs(dmin - F), Math.abs(dmax - F));
    // dualZ(L)==0 even when F is not perpendicular to the lens axes.
    // rho bounds physical |L|; coordinate lens coefficients remain r*lx/r*ly.
    const radius = focal * r * difference / (zmin * (F - rho));
    const expansion = radius + 2 + epsilon * Math.max(1, condition) * (1 + Math.abs(radius) + focal + scale / zmin);
    if (!Number.isFinite(expansion) || expansion > Number.MAX_SAFE_INTEGER) {
      maxRadius = Infinity; full('numeric-support-overflow'); break;
    }
    maxRadius = Math.max(maxRadius, expansion);
    const projected = coordinates.map((p, i) => [width / 2 + focal * p[0] / zs[i], height / 2 + camera.ySign * focal * p[1] / zs[i]]);
    if (!projected.flat().every(Number.isFinite)) { full('numeric-projection-overflow'); break; }
    const xs = projected.map(p => p[0]), ys = projected.map(p => p[1]);
    const rounding = epsilon * Math.max(1, condition) * (1 + Math.max(...xs.map(Math.abs), ...ys.map(Math.abs)));
    const rect = [Math.max(0, Math.floor(Math.min(...xs) - expansion - rounding)),
      Math.max(0, Math.floor(Math.min(...ys) - expansion - rounding)),
      Math.min(width, Math.ceil(Math.max(...xs) + expansion + rounding)),
      Math.min(height, Math.ceil(Math.max(...ys) + expansion + rounding))];
    if (rect[0] < rect[2] && rect[1] < rect[3]) rects.push(Object.freeze(rect));
  }
  if (global) {
    words.fill(1); rects.length = 0; rects.push(Object.freeze([0, 0, width, height]));
  } else {
    // Union in O(rectangles + tile area), never pixel-times-rectangle work.
    const stride = tileWidth + 1, difference = new Int32Array(stride * (tileHeight + 1));
    for (const [x0, y0, x1, y1] of rects) {
      const a = Math.floor(x0 / 8), b = Math.floor(y0 / 8), c = Math.ceil(x1 / 8), d = Math.ceil(y1 / 8);
      difference[b * stride + a]++; difference[b * stride + c]--;
      difference[d * stride + a]--; difference[d * stride + c]++;
    }
    for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
      const at = y * stride + x;
      difference[at] += (x ? difference[at - 1] : 0) + (y ? difference[at - stride] : 0) - (x && y ? difference[at - stride - 1] : 0);
      words[y * tileWidth + x] = difference[at] > 0 ? 1 : 0;
    }
  }
  return Object.freeze({ words, rects: Object.freeze(rects), global, reasons: Object.freeze(reasons), maxRadius,
    size: Object.freeze([width, height]), tileSize: Object.freeze([tileWidth, tileHeight]), boundCount: boxes.length,
    callerContractsRequired: true, portableWgslCertificate: false,
    scope: 'listed finite opaque bounds only; not shadow/reflection/whole-scene completeness' });
}

/** Tile-grid artistic transition, not additional physical visibility proof or
 * history policy. Reconstruct with clamped bilinear q=(pixel+.5)/8-.5. A one
 * tile unit-weight guard keeps every core pixel's four taps exactly one.
 * Upload arrays are fresh/mutable; metadata is copied/frozen. */
export function planOpticalGeometryTransition({ plan, transitionPixels = 16 } = {}) {
  if (!Number.isInteger(transitionPixels) || transitionPixels < 1 || transitionPixels > 128)
    throw RangeError('Geometry transition must be integer 1..128');
  const dense = (value, length) => Array.isArray(value) && value.length === length
    && Array.from({ length }, (_, i) => Object.hasOwn(value, i)).every(Boolean);
  if (!plan || typeof plan !== 'object' || !dense(plan.size, 2)
    || !plan.size.every(v => Number.isInteger(v) && v >= 1 && v <= 16384)
    || plan.size[0] * plan.size[1] > 4 * 1024 ** 2 || typeof plan.global !== 'boolean')
    throw TypeError('Bounded geometry plan required');
  const [width, height] = plan.size, tileWidth = Math.ceil(width / 8), tileHeight = Math.ceil(height / 8);
  if (!dense(plan.tileSize, 2) || plan.tileSize[0] !== tileWidth || plan.tileSize[1] !== tileHeight
    || !(plan.words instanceof Uint32Array) || !(plan.words.buffer instanceof ArrayBuffer)
    || plan.words.length !== tileWidth * tileHeight || !plan.words.every(v => v === 0 || v === 1)
    || !Array.isArray(plan.rects) || plan.rects.length > 128 || !dense(plan.rects, plan.rects.length))
    throw TypeError('Geometry plan words/rectangles required');
  const rects = plan.rects.map(rect => {
    if (!dense(rect, 4) || !rect.every(Number.isSafeInteger) || rect[0] < 0 || rect[1] < 0
      || rect[0] >= rect[2] || rect[1] >= rect[3] || rect[2] > width || rect[3] > height)
      throw RangeError('Exclusive bounded geometry rectangle required');
    return Object.freeze(rect.slice());
  });
  if (plan.global && (rects.length !== 1 || rects[0].some((v, i) => v !== [0, 0, width, height][i])))
    throw RangeError('FULL geometry plan must have one full-view rectangle');
  const coreWords = plan.words.slice(), words = new Uint32Array(coreWords.length), weights = new Float32Array(coreWords.length);
  const stride = tileWidth + 1, raster = new Int32Array(stride * (tileHeight + 1));
  for (const [x0, y0, x1, y1] of rects) {
    const a = Math.floor(x0 / 8), b = Math.floor(y0 / 8), c = Math.ceil(x1 / 8), d = Math.ceil(y1 / 8);
    raster[b * stride + a]++; raster[b * stride + c]--;
    raster[d * stride + a]--; raster[d * stride + c]++;
  }
  for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
      const at = y * stride + x;
      raster[at] += (x ? raster[at - 1] : 0) + (y ? raster[at - stride] : 0) - (x && y ? raster[at - stride - 1] : 0);
      if (Number(raster[at] > 0) !== coreWords[y * tileWidth + x]) throw RangeError('Geometry mask/rectangle mismatch');
  }
  const fadeTiles = Math.ceil(transitionPixels / 8), guardTiles = 1;
  if (plan.global) {
    weights.fill(1); words.fill(1);
  } else if (rects.length) {
    const distance = new Uint8Array(coreWords.length), cap = guardTiles + fadeTiles;
    for (let p = 0; p < distance.length; p++) distance[p] = coreWords[p] ? 0 : cap;
    // Exact capped Chebyshev distance on the coarse grid, not full-view pixels.
    for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
      const at = y * tileWidth + x; let value = distance[at];
      if (x) value = Math.min(value, distance[at - 1] + 1);
      if (y) {
        value = Math.min(value, distance[at - tileWidth] + 1);
        if (x) value = Math.min(value, distance[at - tileWidth - 1] + 1);
        if (x + 1 < tileWidth) value = Math.min(value, distance[at - tileWidth + 1] + 1);
      }
      distance[at] = value;
    }
    for (let y = tileHeight - 1; y >= 0; y--) for (let x = tileWidth - 1; x >= 0; x--) {
      const at = y * tileWidth + x; let value = distance[at];
      if (x + 1 < tileWidth) value = Math.min(value, distance[at + 1] + 1);
      if (y + 1 < tileHeight) {
        value = Math.min(value, distance[at + tileWidth] + 1);
        if (x) value = Math.min(value, distance[at + tileWidth - 1] + 1);
        if (x + 1 < tileWidth) value = Math.min(value, distance[at + tileWidth + 1] + 1);
      }
      distance[at] = value;
    }
    for (let p = 0; p < weights.length; p++) {
      const t = Math.min(1, Math.max(0, distance[p] - guardTiles) / fadeTiles);
      weights[p] = 1 - t * t * (3 - 2 * t);
    }
    for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
      let positive = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < tileWidth && yy < tileHeight && weights[yy * tileWidth + xx] > 0) positive = true;
      }
      words[y * tileWidth + x] = Number(positive);
    }
  }
  return Object.freeze({ words, weights, coreWords, size: Object.freeze([width, height]),
    tileSize: Object.freeze([tileWidth, tileHeight]), weightSize: Object.freeze([tileWidth, tileHeight]), guardTiles, fadeTiles,
    rects: Object.freeze(rects), global: plan.global, transitionPixels, callerContractsRequired: true,
    portableWgslCertificate: false, scope: 'artistic transition outside listed opaque geometry core; not history or physical visibility proof' });
}
