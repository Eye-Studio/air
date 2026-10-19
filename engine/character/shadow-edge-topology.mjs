const owned = new WeakMap();
const MISSING = 0xffffffff;
const shared = view => typeof SharedArrayBuffer !== 'undefined'
  && view.buffer instanceof SharedArrayBuffer;

/** Build exact bind-position adjacency, without changing the original mesh.
 * Edges are (a,b,opp0,opp1): face0 winds (a,b,opp0), face1 (b,a,opp1).
 * Missing opposite vertices/face IDs are UINT32_MAX. Nonmanifold records retain
 * the first two incidences for diagnostics only; such topology is never usable.
 */
export function createCharacterEdgeTopology(positions, indices) {
  if (!(positions instanceof Float32Array)
    || !(indices instanceof Uint16Array || indices instanceof Uint32Array)) {
    throw new TypeError('Expected Float32Array positions and Uint16/32Array indices');
  }
  if (shared(positions) || shared(indices)) throw new TypeError('Shared inputs are not supported');
  if (positions.length % 3 || indices.length % 3) throw new RangeError('Expected xyz positions and triangle indices');
  const vertexCount = positions.length / 3;
  const triangleCount = indices.length / 3;
  if (vertexCount > 262144 || triangleCount > 131072) throw new RangeError('Character topology limit exceeded');
  const bind = new Float32Array(positions);
  const triangles = new Uint32Array(indices);
  if (!bind.every(Number.isFinite)) throw new RangeError('Nonfinite bind position');
  if (!triangles.every(i => i < vertexCount)) throw new RangeError('Triangle index out of range');

  const representativeOf = new Uint32Array(vertexCount);
  const welds = new Map();
  for (let i = 0; i < vertexCount; i++) {
    const p = i * 3;
    // Number serialization is injective for finite f32 values, except the
    // intentional -0/+0 canonicalization. Never use an epsilon or UV welding.
    const key = `${bind[p]},${bind[p + 1]},${bind[p + 2]}`;
    let rep = welds.get(key);
    if (rep === undefined) { rep = i; welds.set(key, rep); }
    representativeOf[i] = rep;
  }
  for (let i = 0; i < triangles.length; i++) triangles[i] = representativeOf[triangles[i]];

  const counts = { boundary: 0, nonmanifold: 0, inconsistentOrientation: 0, degenerateFaces: 0 };
  const records = new Map();
  function addEdge(a, b, opposite, face) {
    const key = Math.min(a, b) * 262144 + Math.max(a, b);
    const edge = records.get(key);
    if (!edge) {
      records.set(key, { a, b, opposite, face, opposite1: MISSING, face1: MISSING, incidences: 1, forward: 1 });
    } else {
      edge.incidences++;
      if (a === edge.a && b === edge.b) edge.forward++;
      if (edge.incidences === 2) { edge.opposite1 = opposite; edge.face1 = face; }
    }
  }
  for (let face = 0; face < triangleCount; face++) {
    const [a, b, c] = triangles.subarray(face * 3, face * 3 + 3);
    const ax = bind[b * 3] - bind[a * 3], ay = bind[b * 3 + 1] - bind[a * 3 + 1], az = bind[b * 3 + 2] - bind[a * 3 + 2];
    const bx = bind[c * 3] - bind[a * 3], by = bind[c * 3 + 1] - bind[a * 3 + 1], bz = bind[c * 3 + 2] - bind[a * 3 + 2];
    if (a === b || b === c || c === a
      || (ay * bz - az * by === 0 && az * bx - ax * bz === 0 && ax * by - ay * bx === 0)) counts.degenerateFaces++;
    // Keep all three incidences, including those belonging to bad triangles.
    addEdge(a, b, c, face); addEdge(b, c, a, face); addEdge(c, a, b, face);
  }
  const edges = new Uint32Array(records.size * 4);
  const adjacentFaces = new Uint32Array(records.size * 2);
  let i = 0;
  for (const edge of records.values()) {
    if (edge.incidences === 1) counts.boundary++;
    if (edge.incidences > 2) counts.nonmanifold++;
    if (edge.incidences > 1 && (edge.forward > 1 || edge.incidences - edge.forward > 1)) counts.inconsistentOrientation++;
    edges.set([edge.a, edge.b, edge.opposite, edge.opposite1], i * 4);
    adjacentFaces.set([edge.face, edge.face1], i * 2);
    i++;
  }
  const state = { vertexCount, triangleCount, weldedVertexCount: welds.size,
    edges, representativeOf, triangles, adjacentFaces, counts,
    usable: triangleCount > 0 && Object.values(counts).every(count => count === 0) };
  const topology = snapshot(state);
  owned.set(topology, state);
  return topology;
}

function snapshot(state) {
  return { ...state, edges: state.edges.slice(), representativeOf: state.representativeOf.slice(),
    triangles: state.triangles.slice(), adjacentFaces: state.adjacentFaces.slice(), counts: { ...state.counts } };
}

/** Public views are untrusted diagnostics; only this accessor reads owned data. */
export function getCharacterEdgeTopologySnapshot(topology) {
  const state = owned.get(topology);
  if (!state) throw new TypeError('Unowned character edge topology');
  return snapshot(state);
}

/** Check every original vertex: bind-coincident skin/UV vertices may separate. */
export function validateCharacterEdgePose(topology, posed) {
  const state = owned.get(topology);
  if (!state || !state.usable || !(posed instanceof Float32Array) || shared(posed)
    || posed.length !== state.vertexCount * 3) return false;
  for (let i = 0; i < state.vertexCount; i++) {
    const rep = state.representativeOf[i] * 3;
    for (let axis = 0; axis < 3; axis++) {
      const value = posed[i * 3 + axis];
      if (!Number.isFinite(value) || value !== posed[rep + axis]) return false;
    }
  }
  return true;
}
