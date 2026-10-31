import { boundSphericalBilinearQuad } from './spherical-bilinear-error.mjs';

const RAD = Math.PI / 180;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const mix = (a, b, t) => a + (b - a) * t;
const key = (x, y) => x + ':' + y;

/** Pure source-grid geometry cooker. Input is one owned PixelIsPoint bilinear
 * field, NOT a blended/composed world. The positional bound is not a ray-root,
 * normal or GPU-arithmetic certificate. Nothing here changes world authority.
 */
export function createSourceAlignedPlanetMesh({ grid, rectangle, radius, generation,
  positionErrorMeters, maxLeaves = 8192, maxDepth = 24 } = {}) {
  if (!grid || grid.horizontalCrs !== 4326 || grid.verticalCrs !== 3855 || grid.grid !== 'PixelIsPoint') {
    throw TypeError('Source mesh requires EPSG:4326/3855 PixelIsPoint');
  }
  const { width, height } = grid;
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)) throw RangeError('Source mesh dimensions');
  if (!(grid.samples instanceof Float32Array || grid.samples instanceof Float64Array)
    || grid.samples.length !== width * height) throw TypeError('Source mesh sample shape');
  if (typeof SharedArrayBuffer !== 'undefined' && grid.samples.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Source mesh requires an immutable-generation snapshot, not shared storage');
  }
  if (!Array.isArray(grid.origin) || !Array.isArray(grid.step) || grid.origin.length !== 2 || grid.step.length !== 2
    || ![...grid.origin, ...grid.step].every(finite)) throw TypeError('Source mesh geographic frame');
  const [lon0, lat0] = [...grid.origin], [dx, dy] = [...grid.step];
  if (!(dx > 0 && dy < 0) || dx * (width - 1) > 5 || -dy * (height - 1) > 5
    || Math.abs(lon0) > 360 || Math.abs(lon0 + dx * (width - 1)) > 360
    || lat0 > 85 || lat0 + dy * (height - 1) < -85) throw RangeError('Source mesh nonpolar local domain');
  if (!finite(radius) || radius <= 0 || !finite(positionErrorMeters) || positionErrorMeters <= 0) throw RangeError('Source mesh radius/error');
  if (typeof generation !== 'string' || !generation.trim() || generation.length > 1024 || /[\x00-\x1f]/.test(generation)) {
    throw TypeError('Source mesh generation');
  }
  if (!Number.isInteger(maxLeaves) || maxLeaves < 1 || maxLeaves > 32768
    || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 24) throw RangeError('Source mesh work budget');
  if (!rectangle) throw TypeError('Source mesh rectangle');
  const { x0, y0, x1, y1 } = rectangle;
  if (![x0, y0, x1, y1].every(Number.isInteger) || !(x0 >= 0 && y0 >= 0 && x1 < width && y1 < height && x1 > x0 && y1 > y0)) {
    throw RangeError('Source mesh aligned rectangle');
  }
  const samples = grid.samples.slice();
  let minimum = Infinity, maximum = -Infinity, sampleCount = 0;
  for (const value of samples) {
    if (!finite(value) || !finite(radius + value) || radius + value <= 0) throw RangeError('Source mesh radial samples');
    minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
  }
  function sample(x, y) {
    sampleCount++;
    const i = Math.min(width - 2, Math.floor(x)), j = Math.min(height - 2, Math.floor(y));
    return mix(mix(samples[j * width + i], samples[j * width + i + 1], x - i),
      mix(samples[(j + 1) * width + i], samples[(j + 1) * width + i + 1], x - i), y - j);
  }
  function point(x, y) {
    const lat = (lat0 + dy * y) * RAD, lon = (lon0 + dx * x) * RAD, r = radius + sample(x, y);
    return [r * Math.cos(lat) * Math.sin(lon), r * Math.sin(lat), r * Math.cos(lat) * Math.cos(lon)];
  }
  const anchorArray = point((x0 + x1) / 2, (y0 + y1) / 2);
  const anchorHeight = sample((x0 + x1) / 2, (y0 + y1) / 2);
  const localExtent = (radius + maximum) * ((x1 - x0) * dx - (y1 - y0) * dy) * RAD / 2
    + Math.max(Math.abs(minimum - anchorHeight), Math.abs(maximum - anchorHeight));
  const packingReserveMeters = Math.sqrt(3) * localExtent * 2 ** -24
    + 1024 * Number.EPSILON * Math.max(radius, Math.abs(minimum), Math.abs(maximum));
  const geometryBudget = positionErrorMeters - packingReserveMeters;
  if (!(geometryBudget > 0) || !finite(localExtent)) throw RangeError('Source mesh packing reserve exceeds error budget');
  const leaves = [], pending = [{ x0, y0, x1, y1, depth: 0 }];
  function knots(a, b) {
    const values = [a];
    for (let i = Math.floor(a) + 1; i < b; i++) values.push(i);
    values.push(b); return values;
  }
  while (pending.length) {
    const node = pending.pop(), { x0: a, x1: b, y0: c, y1: d } = node;
    const heights = [sample(a, c), sample(b, c), sample(a, d), sample(b, d)];
    const base = boundSphericalBilinearQuad({ radius, heights, fan: true,
      latitudeRadians: [(lat0 + dy * c) * RAD, (lat0 + dy * d) * RAD],
      longitudeRadians: [(lon0 + dx * a) * RAD, (lon0 + dx * b) * RAD] });
    let heightError = 0, accepted = base.positionErrorMeters <= geometryBudget;
    if (accepted) {
      const xs = knots(a, b), ys = knots(c, d), allowed = (geometryBudget - base.positionErrorMeters) / 2;
      outer: for (const y of ys) for (const x of xs) {
        const u = (x - a) / (b - a), v = (y - c) / (d - c);
        const coarse = mix(mix(heights[0], heights[1], u), mix(heights[2], heights[3], u), v);
        heightError = Math.max(heightError, Math.abs(sample(x, y) - coarse));
        if (heightError > allowed) { accepted = false; break outer; }
      }
    }
    if (accepted) {
      leaves.push(Object.freeze({ ...node, heightErrorMeters: heightError,
        positionErrorMeters: base.positionErrorMeters + 2 * heightError }));
    } else {
      if (node.depth >= maxDepth || leaves.length + pending.length + 2 > maxLeaves) throw RangeError('Source mesh refinement budget exhausted');
      const longitudeLength = (b - a) * dx * Math.cos((lat0 + dy * (c + d) / 2) * RAD);
      if (longitudeLength >= (d - c) * -dy) {
        const m = (a + b) / 2;
        pending.push({ ...node, x0: m, depth: node.depth + 1 }, { ...node, x1: m, depth: node.depth + 1 });
      } else {
        const m = (c + d) / 2;
        pending.push({ ...node, y0: m, depth: node.depth + 1 }, { ...node, y1: m, depth: node.depth + 1 });
      }
    }
  }
  // Collect all edge endpoints before triangulation: coarse neighbours adopt
  // fine endpoints, so every internal edge has identical vertex ownership.
  const horizontal = new Map(), vertical = new Map();
  function edge(map, at, value) { if (!map.has(at)) map.set(at, new Set()); map.get(at).add(value); }
  for (const n of leaves) for (const x of [n.x0, n.x1]) for (const y of [n.y0, n.y1]) {
    edge(horizontal, y, x); edge(vertical, x, y);
  }
  for (const map of [horizontal, vertical]) for (const [at, values] of map) map.set(at, [...values].sort((a, b) => a - b));
  const vertexMap = new Map(), packed = [], coordinates = [], triangles = [];
  let maxPackingErrorMeters = 0;
  function vertex(x, y) {
    const id = key(x, y);
    if (vertexMap.has(id)) return vertexMap.get(id);
    const source = point(x, y), index = packed.length / 3;
    if (index >= 257 * 257) throw RangeError('Source mesh vertex budget exhausted');
    const local = source.map((value, axis) => value - anchorArray[axis]), values = local.map(Math.fround);
    if (!values.every(finite)) throw RangeError('Source mesh packing overflow');
    maxPackingErrorMeters = Math.max(maxPackingErrorMeters, Math.hypot(...values.map((v, axis) => v - local[axis])));
    packed.push(...values); coordinates.push(x, y); vertexMap.set(id, index); return index;
  }
  for (const n of leaves) {
    const boundary = [];
    for (const y of vertical.get(n.x0)) if (y >= n.y0 && y < n.y1) boundary.push(vertex(n.x0, y));
    for (const x of horizontal.get(n.y1)) if (x >= n.x0 && x < n.x1) boundary.push(vertex(x, n.y1));
    for (const y of [...vertical.get(n.x1)].reverse()) if (y > n.y0 && y <= n.y1) boundary.push(vertex(n.x1, y));
    for (const x of [...horizontal.get(n.y0)].reverse()) if (x > n.x0 && x <= n.x1) boundary.push(vertex(x, n.y0));
    const center = vertex((n.x0 + n.x1) / 2, (n.y0 + n.y1) / 2);
    for (let i = 0; i < boundary.length; i++) triangles.push(center, boundary[i], boundary[(i + 1) % boundary.length]);
  }
  if (triangles.length > 6 * 256 ** 2) throw RangeError('Source mesh triangle budget exhausted');
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = triangles.slice(i, i + 3).map(n => n * 3);
    const u = [0, 1, 2].map(k => packed[b + k] - packed[a + k]), v = [0, 1, 2].map(k => packed[c + k] - packed[a + k]);
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    if (!(area > 0) || !finite(area)) throw RangeError('Source mesh packed triangle degeneracy');
  }
  const geometricErrorMeters = Math.max(...leaves.map(n => n.positionErrorMeters));
  const boundedPositionErrorMeters = geometricErrorMeters + maxPackingErrorMeters;
  if (boundedPositionErrorMeters > positionErrorMeters) throw RangeError('Source mesh final error budget exceeded');
  return Object.freeze({ generation, radius, anchor: Object.freeze({ x: anchorArray[0], y: anchorArray[1], z: anchorArray[2] }),
    rectangle: Object.freeze({ x0, y0, x1, y1 }), positions: new Float32Array(packed), indices: new Uint32Array(triangles),
    sourceCoordinates: new Float64Array(coordinates), leaves: Object.freeze(leaves),
    geometricErrorMeters, maxPackingErrorMeters, packingReserveMeters, boundedPositionErrorMeters, sampleCount });
}
