import { createPlanetMeshCoverPlan } from './planet-mesh-cover-plan.mjs';
import { createCubeSphereSector, intersectCubeSphereSector } from '../geometry/cube-sphere-sector.mjs';
import { preparePlanetSectorHeightBounds } from './planet-sector-height-bounds.mjs';

const owned = new WeakSet();
const axes = ['x', 'y', 'z'];
const key = cell => `${cell.face}/${cell.level}/${cell.x}/${cell.y}`;
function union(bounds) {
  return Object.freeze({ min: Object.freeze(Object.fromEntries(axes.map(axis => [axis, Math.min(...bounds.map(b => b.min[axis]))]))),
    max: Object.freeze(Object.fromEntries(axes.map(axis => [axis, Math.max(...bounds.map(b => b.max[axis]))]))) });
}

/** Immutable-generation CPU cooker. Curved source enclosures replace triangle
 * chords only as SEARCH volumes; no height geometry or GPU surface is emitted.
 * Uses the existing complete globe plan, not a camera-only island or skirts.
 */
export function createPlanetSectorCover({ packet, radius, generation, refine = [], maxLeaves = 512,
  maxLevel = 30, maxIndexBytes = 16 * 1024 * 1024 } = {}) {
  const plan = createPlanetMeshCoverPlan({ generation, refine, maxLeaves, maxLevel });
  const heightSource = preparePlanetSectorHeightBounds(packet, { radius, generation, maxIndexBytes });
  const sectors = plan.cells.map(cell => {
    const height = heightSource.query(cell);
    return createCubeSphereSector({ cell, radius, minimumHeight: height.minimum, maximumHeight: height.maximum });
  });
  const leaves = new Map(plan.cells.map((cell, index) => [key(cell), index]));
  const parents = new Set();
  for (const cell of plan.cells) for (let level = cell.level - 1; level >= 0; level--) {
    const scale = 2 ** (cell.level - level);
    parents.add(key({ face: cell.face, level, x: Math.floor(cell.x / scale), y: Math.floor(cell.y / scale) }));
  }
  const nodes = [];
  function visit(cell) {
    const at = nodes.length, leaf = leaves.get(key(cell)); nodes.push(null);
    let bounds;
    if (leaf !== undefined) bounds = sectors[leaf].bounds;
    else {
      if (!parents.has(key(cell))) throw Error('Incomplete curved sector cover');
      const children = [];
      for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
        children.push(visit({ face: cell.face, level: cell.level + 1, x: cell.x * 2 + x, y: cell.y * 2 + y }));
      }
      bounds = union(children);
    }
    nodes[at] = Object.freeze({ bounds, sectorIndex: leaf ?? -1, escape: nodes.length });
    return bounds;
  }
  nodes.push(null);
  const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map(face => visit({ face, level: 0, x: 0, y: 0 }));
  nodes[0] = Object.freeze({ bounds: union(faces), sectorIndex: -1, escape: nodes.length });
  const cover = Object.freeze({ generation, radius, plan, sectors: Object.freeze(sectors), nodes: Object.freeze(nodes),
    sourceVersion: heightSource.version, indexBytes: heightSource.indexBytes, pointCount: heightSource.pointCount,
    gpuAdmitted: false });
  owned.add(cover); return cover;
}

/** CPU candidate oracle; not closest terrain hits. Keep every surviving shell
 * interval, including later ones needed after scene/terrain masks.
 */
export function queryPlanetSectorCover(cover, ray) {
  if (!owned.has(cover)) throw TypeError('Owned curved sector cover required');
  const { origin, direction, bodyCenter = { x: 0, y: 0, z: 0 }, minT = 0, maxT = 1e12 } = ray ?? {};
  if (![origin, direction, bodyCenter].every(v => v && axes.every(axis => Number.isFinite(v[axis])))
    || ![minT, maxT].every(Number.isFinite) || minT < 0 || maxT < minT
    || !axes.some(axis => direction[axis] !== 0)) throw TypeError('Curved cover ray');
  const local = Object.fromEntries(axes.map(axis => [axis, origin[axis] - bodyCenter[axis]]));
  if (!axes.every(axis => Number.isFinite(local[axis]))) throw RangeError('Curved cover ray subtraction overflow');
  function intersects(bounds) {
    let enter = minT, exit = maxT;
    for (const axis of axes) {
      if (direction[axis] === 0) { if (local[axis] < bounds.min[axis] || local[axis] > bounds.max[axis]) return false; continue; }
      const a = (bounds.min[axis] - local[axis]) / direction[axis], b = (bounds.max[axis] - local[axis]) / direction[axis];
      enter = Math.max(enter, Math.min(a, b)); exit = Math.min(exit, Math.max(a, b));
      if (enter > exit) return false;
    }
    return true;
  }
  const candidates = []; let visitedNodes = 0;
  for (let at = 0; at < cover.nodes.length;) {
    const node = cover.nodes[at]; visitedNodes++;
    if (!intersects(node.bounds)) { at = node.escape; continue; }
    if (node.sectorIndex >= 0) {
      const intervals = intersectCubeSphereSector(cover.sectors[node.sectorIndex], { origin: local, direction, minT, maxT });
      if (intervals.length) candidates.push(Object.freeze({ sectorIndex: node.sectorIndex,
        intervals: Object.freeze(intervals.map(interval => Object.freeze(interval))) }));
    }
    at++;
  }
  candidates.sort((a, b) => a.intervals[0][0] - b.intervals[0][0] || a.sectorIndex - b.sectorIndex);
  return Object.freeze({ candidates: Object.freeze(candidates), visitedNodes });
}
