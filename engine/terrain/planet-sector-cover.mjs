import { createPlanetMeshCoverPlan } from './planet-mesh-cover-plan.mjs';
import { createCubeSphereSector, intersectCubeSphereSector, packCubeSphereSectorView } from '../geometry/cube-sphere-sector.mjs';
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

/** One owned view bank, vec4-addressed little-endian wire layout. Header2vec4,
 * nodes3vec4 (bounds, bounds, sector/escape/tag/reserved), sectors12vec4.
 * Parent bounds union OUTWARD-ROUNDED child bounds, never inward f32 casts.
 * RHI publication/source identity is intentionally not implied by these bytes.
 */
export function packPlanetSectorCoverView(cover, view) {
  if (!owned.has(cover)) throw TypeError('Owned curved sector cover required');
  const count = cover.nodes.length, sectorCount = cover.sectors.length;
  if (count > 2048 || sectorCount > 512) throw RangeError('GPU curved cover budget');
  const sectorOffset = 2 + count * 3, length = sectorOffset + sectorCount * 12;
  const bytes = new ArrayBuffer(length * 16), data = new DataView(bytes);
  const packed = cover.sectors.map(sector => packCubeSphereSectorView(sector, view));
  const bounds = new Array(count);
  for (let i = count - 1; i >= 0; i--) {
    const node = cover.nodes[i];
    if (node.sectorIndex >= 0) {
      const source = packed[node.sectorIndex]; bounds[i] = [source.slice(0, 3), source.slice(4, 7)];
    } else {
      const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      for (let child = i + 1; child < node.escape; child = cover.nodes[child].escape) {
        for (let axis = 0; axis < 3; axis++) {
          low[axis] = Math.min(low[axis], bounds[child][0][axis]); high[axis] = Math.max(high[axis], bounds[child][1][axis]);
        }
      }
      bounds[i] = [low, high];
    }
    const at = (2 + i * 3) * 16;
    for (let axis = 0; axis < 3; axis++) {
      data.setFloat32(at + axis * 4, bounds[i][0][axis], true);
      data.setFloat32(at + 16 + axis * 4, bounds[i][1][axis], true);
    }
    data.setFloat32(at + 12, 1, true); data.setFloat32(at + 28, 1, true);
    data.setUint32(at + 32, node.sectorIndex < 0 ? 0xffffffff : node.sectorIndex, true);
    data.setUint32(at + 36, node.escape, true); data.setUint32(at + 40, 1, true);
  }
  packed.forEach((sector, index) => sector.forEach((value, component) => data.setFloat32(
    sectorOffset * 16 + index * 192 + component * 4, value, true)));
  [0x43534331, 1, count, sectorCount, 2, sectorOffset, length, 0].forEach((value, i) => data.setUint32(i * 4, value, true));
  return Object.freeze({ bytes: new Uint8Array(bytes), generation: cover.generation,
    nodeCount: count, sectorCount, vec4Count: length, gpuAdmitted: false });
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
