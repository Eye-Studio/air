// QA immutable source-coordinate bounds. No world traversal or GPU owner implied.
import { assertOwnedHeightSnapshot } from './captured-height-hierarchies.mjs';
import { boundReliefCoreSourceF32 } from './relief-core-source-bound.mjs';
import { f32Sub } from './relief-f32-ops.mjs';

const owned = new WeakSet();
const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
const pair = a => Array.isArray(a) && a.length === 2 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v) && a[0] <= a[1];
const intersects = (a, b) => a.x[0] <= b.x[1] && a.x[1] >= b.x[0] && a.y[0] <= b.y[1] && a.y[1] >= b.y[0];

export function prepareReliefCoreSourceCover(snapshot, { maxNodes = 1023, maxDepth = 18 } = {}) {
  assertOwnedHeightSnapshot(snapshot);
  if (snapshot.version !== 3 || !snapshot.shape.kind.endsWith('/parent-v1')) throw TypeError('Owned v3 parent1 source generation required');
  if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 65535 || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 30) {
    throw TypeError('Bounded source partition work required');
  }
  const source = snapshot.sources.actor, blend = source.frame[15];
  const coordinate = { x: [Math.fround(blend + 1), Math.fround(source.width - 2 - blend)],
    y: [Math.fround(blend + 1), Math.fround(source.height - 2 - blend)] };
  if (!pair(coordinate.x) || !pair(coordinate.y)) throw TypeError('Nonempty interior core required');
  const nodes = [{ coordinate, depth: 0 }];
  // This source partition is prepared independently of any rays or observations.
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]; freeze(node.coordinate);
    const sample = boundReliefCoreSourceF32(source, node.coordinate);
    node.height = sample.height; node.reason = sample.reason; node.children = null;
    if (node.depth === maxDepth || nodes.length + 2 > maxNodes) continue;
    const axis = node.coordinate.x[1] - node.coordinate.x[0] >= node.coordinate.y[1] - node.coordinate.y[0] ? 'x' : 'y';
    const range = node.coordinate[axis], split = Math.fround(range[0] + (range[1] - range[0]) / 2);
    if (!(split > range[0] && split < range[1])) continue;
    const left = { x: [...node.coordinate.x], y: [...node.coordinate.y] };
    const right = { x: [...node.coordinate.x], y: [...node.coordinate.y] };
    left[axis][1] = split; right[axis][0] = split;
    node.children = [nodes.length, nodes.length + 1];
    nodes.push({ coordinate: left, depth: node.depth + 1 }, { coordinate: right, depth: node.depth + 1 });
  }
  const cover = freeze({ logicalSha256: snapshot.logicalSha256, descriptorOffset: source.descriptorOffset,
    frame: [...source.frame], nodes, maxNodes, maxDepth, finiteParentRequired: true,
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false });
  owned.add(cover); return cover;
}

export function lookupReliefCoreSourceCover(cover, coordinate, radial) {
  if (!owned.has(cover) || !coordinate || !pair(coordinate.x) || !pair(coordinate.y) || !pair(radial)) {
    throw TypeError('Owned core cover, F32 coordinate intervals and radial interval required');
  }
  const no = (reason, visited = 0, leaves = []) => freeze({ height: null, field: null, reason, visited, leaves });
  const root = cover.nodes[0].coordinate;
  if (['x', 'y'].some(a => coordinate[a][0] < root[a][0] || coordinate[a][1] > root[a][1])) return no('Outside prepared unit-weight source core');
  const stack = [0], leaves = [];
  let visited = 0, lower = Infinity, upper = -Infinity, unresolved = false;
  while (stack.length) {
    const id = stack.pop(), node = cover.nodes[id]; visited++;
    if (!intersects(node.coordinate, coordinate)) continue;
    if (node.children) { stack.push(...node.children); continue; }
    leaves.push(id);
    if (!node.height) unresolved = true;
    else { lower = Math.min(lower, node.height[0]); upper = Math.max(upper, node.height[1]); }
  }
  if (!leaves.length) throw Error('Core source partition did not cover interior query');
  if (unresolved) return no('Intersecting unresolved source leaf', visited, leaves);
  const height = [lower, upper];
  return freeze({ height, field: f32Sub(radial, height), reason: null, visited, leaves });
}

export function exportReliefCoreSourceGrid(cover) {
  if (!owned.has(cover)) throw TypeError('Owned source cover required');
  const leaves = cover.nodes.filter(n => !n.children), depth = leaves[0].depth;
  if (leaves.some(n => n.depth !== depth || n.height === null) || leaves.length !== 2 ** depth) {
    throw Error('Complete supported balanced source partition required for direct grid export');
  }
  const width = 2 ** Math.ceil(depth / 2), height = 2 ** Math.floor(depth / 2), root = cover.nodes[0].coordinate;
  const dx = (root.x[1] - root.x[0]) / width, dy = (root.y[1] - root.y[0]) / height;
  const values = new Float32Array(width * height * 8), filled = new Uint8Array(width * height);
  if (!(dx > 0 && dy > 0)) throw Error('Nondegenerate grid required');
  for (const leaf of leaves) {
    const x = Math.round((leaf.coordinate.x[0] - root.x[0]) / dx), y = Math.round((leaf.coordinate.y[0] - root.y[0]) / dy);
    const at = y * width + x;
    if (x < 0 || x >= width || y < 0 || y >= height || filled[at]
        || leaf.coordinate.x[0] !== root.x[0] + x * dx || leaf.coordinate.x[1] !== root.x[0] + (x + 1) * dx
        || leaf.coordinate.y[0] !== root.y[0] + y * dy || leaf.coordinate.y[1] !== root.y[0] + (y + 1) * dy) {
      throw Error('Exact regular source-cell layout required');
    }
    filled[at] = 1;
    values.set([leaf.coordinate.x[0], leaf.coordinate.y[0], leaf.coordinate.x[1], leaf.coordinate.y[1],
      leaf.height[0], leaf.height[1], 0, 0], at * 8);
  }
  if (filled.some(v => v !== 1)) throw Error('Complete grid cells required');
  // Fresh caller-owned upload bytes; mutation cannot modify the source cover.
  // A future GPU consumer must check actual coordinate membership after indexing.
  return Object.freeze({ width, height, stride: 8, values, logicalSha256: cover.logicalSha256,
    coordinate: root, canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false });
}
