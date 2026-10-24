// Returns flat [from, to, ...] pairs in triangle winding, not loop order.
// Vertex IDs define adjacency; coincident positions are deliberately not welded.
export function extractSpectralCascadeBoundaryEdges(mesh) {
  const {positions, indices, vertexCount} = mesh ?? {};
  if (!(positions instanceof Float32Array) || !(indices instanceof Uint32Array)) {
    throw new TypeError('boundary mesh requires Float32Array positions and Uint32Array indices');
  }
  if (!Number.isSafeInteger(vertexCount) || vertexCount < 0 ||
      vertexCount > 0x100000000 || positions.length !== vertexCount * 2 ||
      indices.length % 3 !== 0) {
    throw new RangeError('invalid boundary mesh dimensions');
  }
  for (const coordinate of positions) {
    if (!Number.isFinite(coordinate)) throw new RangeError('nonfinite boundary mesh position');
  }

  const triangles = new Set();
  const edges = new Map();
  function addEdge(from, to) {
    const key = from < to ? `${from},${to}` : `${to},${from}`;
    const edge = edges.get(key);
    if (!edge) {
      edges.set(key, {from, to, count: 1});
    } else {
      if (edge.count === 2) throw new Error('nonmanifold boundary mesh edge');
      if (edge.from === from) throw new Error('same-direction paired boundary mesh edge');
      edge.count = 2;
    }
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount) {
      throw new RangeError('invalid boundary mesh index');
    }
    if (a === b || b === c || c === a) throw new Error('degenerate boundary mesh triangle');
    const area = (positions[2*b] - positions[2*a]) * (positions[2*c+1] - positions[2*a+1]) -
      (positions[2*b+1] - positions[2*a+1]) * (positions[2*c] - positions[2*a]);
    if (area === 0) throw new Error('degenerate boundary mesh triangle');
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (triangles.has(key)) throw new Error('duplicate boundary mesh triangle');
    triangles.add(key);
    addEdge(a, b); addEdge(b, c); addEdge(c, a);
  }

  const boundary = [];
  const outgoing = new Set(), incoming = new Set();
  for (const {from, to, count} of edges.values()) {
    if (count !== 1) continue;
    if (outgoing.has(from) || incoming.has(to)) {
      throw new Error('nonmanifold boundary mesh vertex');
    }
    outgoing.add(from); incoming.add(to);
    boundary.push(from, to);
  }
  for (const vertex of outgoing) {
    if (!incoming.has(vertex)) throw new Error('open boundary mesh chain');
  }
  return Uint32Array.from(boundary);
}
