import { CUBE_FACES, cubePoint } from '../geometry/cube-sphere.mjs';

function property(record, key) {
  const descriptor = record && Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw TypeError('Cover plan data property: ' + key);
  return descriptor.value;
}

const key = cell => `${cell.face}/${cell.level}/${cell.x}/${cell.y}`;
const order = (a, b) => CUBE_FACES.indexOf(a.face) - CUBE_FACES.indexOf(b.face)
  || a.level - b.level || a.y - b.y || a.x - b.x;

function neighbors(cells) {
  const lines = new Map();
  for (const cell of cells) {
    const size = 2 ** cell.level;
    const u0 = 2 * cell.x / size - 1, u1 = 2 * (cell.x + 1) / size - 1;
    const v0 = 2 * cell.y / size - 1, v1 = 2 * (cell.y + 1) / size - 1;
    for (const [side, a, b] of [
      ['minU', [u0, v0], [u0, v1]], ['maxU', [u1, v0], [u1, v1]],
      ['minV', [u0, v0], [u1, v0]], ['maxV', [u0, v1], [u1, v1]],
    ]) {
      const p = cubePoint(cell.face, ...a), q = cubePoint(cell.face, ...b);
      const axis = p.findIndex((value, i) => value !== q[i]);
      // Raw dyadic cube coordinates are exact through level30; normalize -0
      // in the fixed coordinates so reversed face joins share the same key.
      const fixed = p.filter((_, i) => i !== axis).map(value => value === 0 ? 0 : value);
      const line = `${axis}/${fixed[0]}/${fixed[1]}`;
      if (!lines.has(line)) lines.set(line, []);
      lines.get(line).push({ cell, side, lo: Math.min(p[axis], q[axis]), hi: Math.max(p[axis], q[axis]) });
    }
  }
  const pairs = [];
  for (const edges of lines.values()) {
    edges.sort((a, b) => a.lo - b.lo || a.hi - b.hi);
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length && edges[j].lo < edges[i].hi; j++) {
        if (edges[i].cell !== edges[j].cell) pairs.push([edges[i], edges[j]]);
      }
    }
  }
  return pairs;
}

/** Whole-globe topology plan only: no resident geometry, field-error bound,
 * data acquisition or render admission. All budget failures throw atomically.
 */
export function createPlanetMeshCoverPlan({ generation, refine = [], maxLeaves = 128, maxLevel = 30 } = {}) {
  if (typeof generation !== 'string' || !generation.trim() || generation.length > 1024 || /[\x00-\x1f]/.test(generation)) {
    throw TypeError('Cover plan generation string required');
  }
  if (!Number.isInteger(maxLeaves) || maxLeaves < 6 || maxLeaves > 4096) throw RangeError('Cover plan leaf budget');
  if (!Number.isInteger(maxLevel) || maxLevel < 0 || maxLevel > 30) throw RangeError('Cover plan maxLevel');
  if (!Array.isArray(refine) || refine.length > 4096) throw RangeError('Cover plan refine budget');
  const requests = Array.from(refine, address => {
    if (!address || ![Object.prototype, null].includes(Object.getPrototypeOf(address))) {
      throw TypeError('Cover plan plain address required');
    }
    const face = property(address, 'face'), level = property(address, 'level');
    const x = property(address, 'x'), y = property(address, 'y');
    if (!CUBE_FACES.includes(face) || !Number.isInteger(level) || level < 0 || level > maxLevel
      || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= 2 ** level || y >= 2 ** level) {
      throw RangeError('Cover plan refine address');
    }
    return { face, level, x, y };
  }).sort(order);
  const leaves = new Map(CUBE_FACES.map(face => {
    const cell = { face, level: 0, x: 0, y: 0 };
    return [key(cell), cell];
  }));
  function split(cell) {
    if (cell.level >= maxLevel) throw RangeError('Cover plan maxLevel split budget');
    if (leaves.size + 3 > maxLeaves) throw RangeError('Cover plan leaf budget exceeded');
    leaves.delete(key(cell));
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const child = { face: cell.face, level: cell.level + 1, x: cell.x * 2 + x, y: cell.y * 2 + y };
      leaves.set(key(child), child);
    }
  }
  for (const request of requests) {
    for (let level = 0; level < request.level; level++) {
      const scale = 2 ** (request.level - level);
      const ancestor = { face: request.face, level, x: Math.floor(request.x / scale), y: Math.floor(request.y / scale) };
      const leaf = leaves.get(key(ancestor));
      if (leaf) split(leaf);
    }
  }
  let pairs;
  for (;;) {
    pairs = neighbors(leaves.values());
    const coarse = new Set();
    for (const [a, b] of pairs) {
      if (a.cell.level + 1 < b.cell.level) coarse.add(a.cell);
      if (b.cell.level + 1 < a.cell.level) coarse.add(b.cell);
    }
    if (!coarse.size) break;
    for (const cell of [...coarse].sort(order)) split(cell);
  }
  const masks = new Map([...leaves.values()].map(cell => [cell, { minU: false, maxU: false, minV: false, maxV: false }]));
  for (const [a, b] of pairs) {
    if (a.cell.level < b.cell.level) masks.get(a.cell)[a.side] = true;
    if (b.cell.level < a.cell.level) masks.get(b.cell)[b.side] = true;
  }
  const cells = [...leaves.values()].sort(order).map(cell => Object.freeze({
    ...cell, edgeRefinement: Object.freeze(masks.get(cell)),
  }));
  return Object.freeze({ generation, cells: Object.freeze(cells) });
}
