const f = Math.fround;
function physicalInside(p, i, j, h) {
  const x = f(p[i * 4] - p[j * 4]), y = f(p[i * 4 + 1] - p[j * 4 + 1]), z = f(p[i * 4 + 2] - p[j * 4 + 2]);
  const xx = f(x * x), yy = f(y * y), zz = f(z * z);
  return f(f(Math.sqrt(f(f(xx + yy) + zz))) / h) < 1
    || f(f(Math.sqrt(f(xx + f(yy + zz)))) / h) < 1;
}

/** Independent graph/readback checks; sampled completeness for large clouds is explicit. */
export function validateBoundaryGpuNeighbors(positions, count, h, offsets, neighbors, status) {
  if (status[0] !== 0 || status[1] !== count || status[2] !== count || status[3] !== count)
    throw Error('GPU neighbor phases incomplete');
  if (offsets.length !== count + 1 || offsets[0] !== 0 || offsets[count] > neighbors.length)
    throw Error('GPU neighbor offsets');
  // Validate every row before reverse-edge searches can visit a later row.
  for (let i = 0; i < count; i++)
    if (offsets[i] > offsets[i + 1] || offsets[i + 1] > neighbors.length)
      throw Error('GPU neighbor nonmonotonic offsets');
  const find = (row, id) => {
    let lo = offsets[row], hi = offsets[row + 1];
    while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (neighbors[mid] < id) lo = mid + 1; else hi = mid; }
    return lo < offsets[row + 1] && neighbors[lo] === id;
  };
  let maxDegree = 0;
  const radius = f(h * (1 + 32 * 2 ** -23));
  for (let i = 0; i < count; i++) {
    if (offsets[i] > offsets[i + 1]) throw Error('GPU neighbor nonmonotonic offsets');
    maxDegree = Math.max(maxDegree, offsets[i + 1] - offsets[i]);
    let previous = -1, self = false;
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e];
      if (j >= count || j <= previous) throw Error('GPU neighbor row ordering');
      previous = j; self ||= j === i;
      if (!find(j, i)) throw Error('GPU neighbor reverse edge missing');
      const r = Math.hypot(positions[i * 4] - positions[j * 4], positions[i * 4 + 1] - positions[j * 4 + 1],
        positions[i * 4 + 2] - positions[j * 4 + 2]);
      if (r > radius * (1 + 16 * 2 ** -23)) throw Error('GPU neighbor distant extra pair');
    }
    if (!self) throw Error('GPU neighbor self missing');
  }
  const rows = count <= 700 ? Array.from({ length: count }, (_, i) => i)
    : Array.from({ length: 24 }, (_, i) => i < 8 ? i : i * 7919 % count);
  for (const i of rows) for (let j = 0; j < count; j++)
    if (physicalInside(positions, i, j, h) && !find(i, j)) throw Error(`GPU physical neighbor omitted ${i}->${j}`);
  return { edges: offsets[count], maxDegree, completenessRows: rows.length,
    scope: count <= 700 ? 'all modeled f32 physical pairs' : '24 sampled modeled f32 rows, not universal completeness proof' };
}
