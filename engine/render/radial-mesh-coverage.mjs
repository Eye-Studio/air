import * as f from '../world/f64-reference-interval.mjs';

const AXES = [[1, 2, 3], [2, 3, 5], [3, 5, 7], [5, 7, 11], [7, 11, 13], [11, 13, 17]];
const point = v => v.map(x => f.interval(x, x));
const cross = (a, b) => [f.sub(f.mul(a[1], b[2]), f.mul(a[2], b[1])),
  f.sub(f.mul(a[2], b[0]), f.mul(a[0], b[2])), f.sub(f.mul(a[0], b[1]), f.mul(a[1], b[0]))];
const shared = a => typeof SharedArrayBuffer !== 'undefined' && a.buffer instanceof SharedArrayBuffer;

/** Exact uploaded-position radial coverage only. No scalar-field equivalence,
 * WGSL arithmetic, intersection robustness or geographic ownership certificate.
 * Positive face determinants give link arcs strictly between zero and pi;
 * one certain tangent-sign winding then excludes multiple radial sheets locally.
 */
export function checkRadialMeshCoverage({ positions, indices } = {}) {
  if (!(positions instanceof Float32Array) || !(indices instanceof Uint32Array)
    || shared(positions) || shared(indices)) throw TypeError('Unshared F32 positions and U32 indices required');
  if (!positions.length || positions.length % 3 || positions.length / 3 > 393216
    || !indices.length || indices.length % 3 || indices.length / 3 > 131072)
    throw RangeError('Radial mesh shape/budget');
  for (const p of positions) if (!Number.isFinite(p) || Math.abs(p) > 65536) throw RangeError('Radial mesh position domain');
  for (const i of indices) if (i >= positions.length / 3) throw RangeError('Radial mesh index');
  const counts = { vertices: positions.length / 3, triangles: indices.length / 3,
    weldedVertices: 0, referencedVertices: 0, edges: 0, euler: null, checkedLinks: 0 };
  const result = (certified, reason) => Object.freeze({ certified, reason,
    counts: Object.freeze({ ...counts }), scope: 'Exact F32-position single radial coverage only; not source-field equivalence' });
  const ids = new Uint32Array(counts.vertices), vertices = [], keys = new Map();
  for (let i = 0; i < counts.vertices; i++) {
    const v = Array.from(positions.subarray(i * 3, i * 3 + 3), x => x === 0 ? 0 : x);
    const key = v.join(',');
    let id = keys.get(key);
    if (id === undefined) { id = vertices.length; keys.set(key, id); vertices.push(point(v)); }
    ids[i] = id;
  }
  counts.weldedVertices = vertices.length;
  const links = new Map(), edges = new Map();
  const addLink = (v, a, b) => {
    let link = links.get(v); if (!link) { link = new Map(); links.set(v, link); }
    if (link.has(a)) return false;
    link.set(a, b); return true;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = ids[indices[t]], b = ids[indices[t + 1]], c = ids[indices[t + 2]];
    if (a === b || b === c || c === a) return result(false, 'degenerate-welded-face');
    if (!(f.dot3(vertices[a], cross(vertices[b], vertices[c])).min > 0))
      return result(false, 'nonpositive-or-uncertain-face');
    if (!addLink(a, b, c) || !addLink(b, c, a) || !addLink(c, a, b))
      return result(false, 'nonmanifold-vertex-link');
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = `${Math.min(u, v)},${Math.max(u, v)}`;
      const edge = edges.get(key) ?? { count: 0, orientation: 0 };
      edge.count++; edge.orientation += u < v ? 1 : -1; edges.set(key, edge);
    }
  }
  counts.referencedVertices = links.size; counts.edges = edges.size;
  counts.euler = links.size - edges.size + counts.triangles;
  for (const edge of edges.values()) if (edge.count !== 2 || edge.orientation !== 0)
    return result(false, 'open-or-nonmanifold-edge');
  const first = links.keys().next().value, visited = new Set([first]), pending = [first];
  while (pending.length) for (const neighbor of links.get(pending.pop()).keys()) {
    if (!visited.has(neighbor)) { visited.add(neighbor); pending.push(neighbor); }
  }
  if (visited.size !== links.size) return result(false, 'disconnected');
  if (counts.euler !== 2) return result(false, 'euler-not-two');
  for (const [v, link] of links) {
    const start = link.keys().next().value, order = [], seen = new Set();
    let u = start;
    while (!seen.has(u)) {
      if (!link.has(u)) return result(false, 'broken-vertex-link');
      seen.add(u); order.push(u); u = link.get(u);
    }
    if (u !== start || seen.size !== link.size || link.size < 3) return result(false, 'non-simple-vertex-link');
    let winding = null;
    for (const rawAxis of AXES) {
      const axis = point(rawAxis), vv = f.dot3(vertices[v], vertices[v]), va = f.dot3(vertices[v], axis);
      const signs = [];
      for (const neighbor of order) {
        const y = f.sub(f.mul(f.dot3(vertices[neighbor], axis), vv),
          f.mul(va, f.dot3(vertices[neighbor], vertices[v])));
        if (y.min > 0) signs.push(1);
        else if (y.max < 0) signs.push(-1);
        else break;
      }
      if (signs.length !== order.length) continue;
      winding = 0;
      for (let i = 0; i < signs.length; i++) if (signs[i] < 0 && signs[(i + 1) % signs.length] > 0) winding++;
      break;
    }
    if (winding === null) return result(false, 'ambiguous-tangent-axis');
    if (winding !== 1) return result(false, 'radial-link-winding-not-one');
    counts.checkedLinks++;
  }
  return result(true, 'single-radial-coverage');
}
