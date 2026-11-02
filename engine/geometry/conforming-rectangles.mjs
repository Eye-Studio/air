const MAX_RECTANGLES = 32768;

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
    throw new TypeError(`${key} must be an own data property`);
  }
  return descriptor.value;
}

function lowerBound(values, target) {
  let lo = 0, hi = values.length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Exact XY topology only. Caller guarantees a disjoint rectangular cover;
 * this helper does not prove global coverage or reject overlaps.
 * The frozen envelope owns detached, writable typed arrays, not input storage.
 */
export function triangulateConformingRectangles(options) {
  if (!options || typeof options !== 'object') throw new TypeError('options required');
  const rectangles = ownData(options, 'rectangles');
  const budget = (key, fallback) => {
    const value = key in options ? ownData(options, key) : fallback;
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError(`${key} must be a Uint32-sized nonnegative integer`);
    }
    return value;
  };
  const maxVertices = budget('maxVertices', 66049);
  const maxTriangles = budget('maxTriangles', 131072);
  if (!Array.isArray(rectangles) || rectangles.length > MAX_RECTANGLES) {
    throw new TypeError('rectangles must be an array of at most 32768 rectangles');
  }
  const horizontal = new Map(), vertical = new Map();
  const addLine = (lines, line, a, b) => {
    if (!lines.has(line)) lines.set(line, new Set());
    lines.get(line).add(a).add(b);
  };
  const rects = [];
  for (let i = 0; i < rectangles.length; i++) {
    const input = ownData(rectangles, String(i));
    if (!input || typeof input !== 'object') throw new TypeError('rectangle required');
    const r = {};
    for (const key of ['minX', 'maxX', 'minY', 'maxY']) {
      r[key] = ownData(input, key);
      if (!Number.isFinite(r[key])) throw new TypeError('finite rectangle coordinates required');
    }
    if (!(r.minX < r.maxX && r.minY < r.maxY)) throw new RangeError('positive rectangle extent required');
    const midpoint = (a, b) => {
      const delta = b - a;
      return Number.isFinite(delta) ? a + delta / 2 : a / 2 + b / 2;
    };
    r.cx = midpoint(r.minX, r.maxX);
    r.cy = midpoint(r.minY, r.maxY);
    if (!(Number.isFinite(r.cx) && Number.isFinite(r.cy) &&
      r.minX < r.cx && r.cx < r.maxX && r.minY < r.cy && r.cy < r.maxY)) {
      throw new RangeError('rectangle needs a finite, distinct interior midpoint');
    }
    addLine(horizontal, r.minY, r.minX, r.maxX);
    addLine(horizontal, r.maxY, r.minX, r.maxX);
    addLine(vertical, r.minX, r.minY, r.maxY);
    addLine(vertical, r.maxX, r.minY, r.maxY);
    rects.push(r);
  }
  for (const lines of [horizontal, vertical]) {
    for (const [key, values] of lines) lines.set(key, [...values].sort((a, b) => a - b));
  }
  const coordinates = [], indices = [], triangleOwners = [];
  const boundaryVertexCounts = new Uint32Array(rects.length);
  const vertices = new Map();
  const vertex = (x, y) => {
    let column = vertices.get(x);
    if (!column) vertices.set(x, column = new Map());
    if (column.has(y)) return column.get(y);
    const index = coordinates.length / 2;
    if (index >= maxVertices) throw new RangeError('maxVertices exceeded');
    column.set(y, index);
    coordinates.push(x, y);
    return index;
  };
  for (let owner = 0; owner < rects.length; owner++) {
    const r = rects[owner];
    const ring = [];
    // CCW: bottom/right ascending, top/left descending. Omit each edge's end.
    const edge = (values, a, b, fixed, isHorizontal, reverse) => {
      const start = lowerBound(values, a), end = lowerBound(values, b);
      const count = end - start;
      if (triangleOwners.length + ring.length + count > maxTriangles) {
        throw new RangeError('maxTriangles exceeded');
      }
      for (let j = 0; j < count; j++) {
        const value = values[reverse ? end - j : start + j];
        ring.push(isHorizontal ? vertex(value, fixed) : vertex(fixed, value));
      }
    };
    edge(horizontal.get(r.minY), r.minX, r.maxX, r.minY, true, false);
    edge(vertical.get(r.maxX), r.minY, r.maxY, r.maxX, false, false);
    edge(horizontal.get(r.maxY), r.minX, r.maxX, r.maxY, true, true);
    edge(vertical.get(r.minX), r.minY, r.maxY, r.minX, false, true);
    const center = vertex(r.cx, r.cy);
    boundaryVertexCounts[owner] = ring.length;
    for (let j = 0; j < ring.length; j++) {
      indices.push(center, ring[j], ring[(j + 1) % ring.length]);
      triangleOwners.push(owner);
    }
  }
  return Object.freeze({
    coordinates: new Float64Array(coordinates),
    indices: new Uint32Array(indices),
    triangleOwners: new Uint32Array(triangleOwners),
    boundaryVertexCounts,
  });
}
