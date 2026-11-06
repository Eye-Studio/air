// QA source-support extrema. No geographic mapping or WGSL certificate implied.
import { nextDown, nextUp } from './composed-height-interval.mjs';
export function createHeightGridHierarchy(samples, { width, height, blockSize = 8, periodicX = false, poles = null } = {}) {
  if (!(samples instanceof Float32Array) || typeof SharedArrayBuffer !== 'undefined' && samples.buffer instanceof SharedArrayBuffer
      || ![width, height].every(n => Number.isInteger(n) && n >= 2 && n <= 4320)
      || samples.length !== width * height || ![1, 2, 4, 8, 16, 32].includes(blockSize)
      || typeof periodicX !== 'boolean' || poles !== null && (!periodicX || !Array.isArray(poles) || poles.length !== 2
        || ![poles[0], poles[1]].every(v => Number.isFinite(v) && Math.fround(v) === v))) {
    throw Error('Finite owned height-grid dimensions/options required');
  }
  const data = samples.slice(), poleValues = poles?.slice();
  if (!data.every(Number.isFinite)) throw Error('Finite height samples required');
  const levels = [];
  const leaf = { width: Math.ceil(width / blockSize), height: Math.ceil(height / blockSize), size: blockSize };
  leaf.min = new Float32Array(leaf.width * leaf.height).fill(Infinity);
  leaf.max = new Float32Array(leaf.min.length).fill(-Infinity);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = Math.floor(y / blockSize) * leaf.width + Math.floor(x / blockSize), value = data[y * width + x];
    leaf.min[at] = Math.min(leaf.min[at], value); leaf.max[at] = Math.max(leaf.max[at], value);
  }
  levels.push(leaf);
  while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
    const child = levels.at(-1), level = { width: Math.ceil(child.width / 2), height: Math.ceil(child.height / 2), size: child.size * 2 };
    level.min = new Float32Array(level.width * level.height).fill(Infinity);
    level.max = new Float32Array(level.min.length).fill(-Infinity);
    for (let y = 0; y < child.height; y++) for (let x = 0; x < child.width; x++) {
      const at = Math.floor(y / 2) * level.width + Math.floor(x / 2), from = y * child.width + x;
      level.min[at] = Math.min(level.min[at], child.min[from]); level.max[at] = Math.max(level.max[at], child.max[from]);
    }
    levels.push(level);
  }
  const root = levels.at(-1), global = [root.min[0], root.max[0]];
  if (poleValues) { global[0] = Math.min(global[0], ...poleValues); global[1] = Math.max(global[1], ...poleValues); }
  const stats = Object.freeze({ width, height, blockSize, periodicX, levels: levels.length,
    nodes: levels.reduce((n, l) => n + l.min.length, 0), indexBytes: levels.reduce((n, l) => n + l.min.byteLength + l.max.byteLength, 0),
    sourceBytes: data.byteLength, minimum: global[0], maximum: global[1] });

  function range({ x0, x1, y0, y1, paddingCells = 0, maxWork = 8192 } = {}) {
    if (![x0, x1, y0, y1, paddingCells].every(Number.isFinite) || x0 > x1 || y0 > y1
        || paddingCells < 0 || paddingCells > 4320 || Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) > 1e9
        || !Number.isInteger(maxWork) || maxWork < 1 || maxWork > 1_000_000) throw Error('Finite ordered support rectangle/work budget required');
    x0 -= paddingCells; x1 += paddingCells; y0 -= paddingCells; y1 += paddingCells;
    if (!periodicX && (x0 < 0 || x1 > width - 1 || y0 < 0 || y1 > height - 1)) return null;
    if (periodicX && (y0 < -.5 || y1 > height - .5)) return null;
    const top = Math.max(0, Math.min(height - 1, Math.floor(y0))), bottom = Math.max(0, Math.min(height - 1, Math.floor(y1) + 1));
    const first = Math.floor(x0), count = Math.floor(x1) + 2 - first;
    let spans;
    if (periodicX && count >= width) spans = [[0, width - 1]];
    else {
      const start = periodicX ? (first % width + width) % width : first, last = start + count - 1;
      spans = last >= width && periodicX ? [[start, width - 1], [0, last % width]] : [[start, Math.min(width - 1, last)]];
    }
    let minimum = Infinity, maximum = -Infinity, visitedNodes = 0, sampleReads = 0;
    const result = (scope, lo = minimum, hi = maximum) => {
      // Covers this module's bounded add/multiply interpolation, not WGSL/trig.
      const guard = 256 * Number.EPSILON * Math.max(1, Math.abs(lo), Math.abs(hi));
      return Object.freeze({ minimum: lo, maximum: hi,
        sampleF64Bounds: Object.freeze([nextDown(lo - guard), nextUp(hi + guard)]),
        visitedNodes, sampleReads, scope, mappingCertificate: false, portableWgslCertificate: false });
    };
    for (const [left, right] of spans) {
      const stack = [[levels.length - 1, 0, 0]];
      while (stack.length) {
        if (visitedNodes + sampleReads >= maxWork) return result('global-budget-fallback', ...global);
        const [depth, nx, ny] = stack.pop(), level = levels[depth]; visitedNodes++;
        const sx = nx * level.size, sy = ny * level.size, ex = Math.min(width - 1, sx + level.size - 1), ey = Math.min(height - 1, sy + level.size - 1);
        if (sx > right || ex < left || sy > bottom || ey < top) continue;
        if (left <= sx && right >= ex && top <= sy && bottom >= ey) {
          const at = ny * level.width + nx;
          minimum = Math.min(minimum, level.min[at]); maximum = Math.max(maximum, level.max[at]);
        } else if (depth) {
          const child = levels[depth - 1];
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            const x = nx * 2 + dx, y = ny * 2 + dy;
            if (x < child.width && y < child.height) stack.push([depth - 1, x, y]);
          }
        } else {
          for (let y = Math.max(sy, top); y <= Math.min(ey, bottom); y++) for (let x = Math.max(sx, left); x <= Math.min(ex, right); x++) {
            if (visitedNodes + sampleReads >= maxWork) return result('global-budget-fallback', ...global);
            const value = data[y * width + x]; sampleReads++;
            minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
          }
        }
      }
    }
    if (poleValues && y0 < 0) { minimum = Math.min(minimum, poleValues[0]); maximum = Math.max(maximum, poleValues[0]); }
    if (poleValues && y1 > height - 1) { minimum = Math.min(minimum, poleValues[1]); maximum = Math.max(maximum, poleValues[1]); }
    return result('hierarchical-support');
  }
  function sample(x, rawY) {
    if (![x, rawY].every(Number.isFinite) || Math.abs(x) > 1e9) throw Error('Finite source coordinate required');
    if (rawY < (periodicX ? -.5 : 0) || rawY > (periodicX ? height - .5 : height - 1)
        || !periodicX && (x < 0 || x > width - 1)) return null;
    const y = Math.max(0, Math.min(height - 1, rawY)), ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const read = (cx, cy) => data[cy * width + (periodicX ? (cx % width + width) % width : Math.min(width - 1, cx))];
    const row = cy => read(ix, cy) * (1 - fx) + read(ix + 1, cy) * fx;
    if (poleValues && rawY < 0) return poleValues[0] + (row(0) - poleValues[0]) * (rawY + .5) * 2;
    if (poleValues && rawY > height - 1) return poleValues[1] + (row(height - 1) - poleValues[1]) * (height - .5 - rawY) * 2;
    return row(iy) * (1 - fy) + row(Math.min(height - 1, iy + 1)) * fy;
  }
  function exportPacked() {
    // Raw source extrema only; no interpolation guard or world/WGSL certificate.
    const nodes = new Float32Array(stats.nodes * 2);
    let offset = 0;
    const packedLevels = levels.map(level => {
      const descriptor = Object.freeze({ width: level.width, height: level.height, size: level.size, offset });
      for (let i = 0; i < level.min.length; i++) {
        nodes[offset++] = level.min[i];
        nodes[offset++] = level.max[i];
      }
      return descriptor;
    });
    return Object.freeze({ nodes, levels: Object.freeze(packedLevels), sourceWidth: width, sourceHeight: height, blockSize });
  }
  return Object.freeze({ stats, range, sample, exportPacked });
}
