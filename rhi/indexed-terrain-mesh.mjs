const xyz = (v, name) => {
  if (!v || !['x', 'y', 'z'].every(k => typeof v[k] === 'number' && Number.isFinite(v[k])))
    throw TypeError(`Indexed terrain: ${name}`);
  return [v.x, v.y, v.z];
};
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

/** Shared regional lattice packing. No camera/physics/renderer publication. */
export function packIndexedTerrainMesh(mesh, { cells, spacing, cellOriginX, cellOriginZ,
  regionOrigin, renderOrigin, east, up, south } = {}) {
  if (!Number.isInteger(cells) || cells < 1 || cells > 512 || cells & cells - 1
      || !Number.isFinite(spacing) || spacing < 1e-6 || cells * spacing > 8192
      || ![cellOriginX, cellOriginZ].every(v => Number.isSafeInteger(v) && Math.abs(v) <= 2 ** 26)
      || mesh?.topology !== 'outer-boundary-locked-acb-bcd-fan'
      || !(mesh.positions instanceof Float64Array) || mesh.positions.length % 3
      || !(mesh.indices instanceof Uint32Array) || !mesh.indices.length || mesh.indices.length % 3
      || mesh.indices.length > 6 * cells * cells
      || !(mesh.sourceVertexIds instanceof Uint32Array) || mesh.sourceVertexIds.length !== mesh.positions.length / 3
      || mesh.positions.length < 9 || mesh.positions.length > (cells + 1) ** 2 * 3
      || !Number.isFinite(mesh.errorMeters) || mesh.errorMeters < 0) throw RangeError('Indexed terrain: mesh/lattice');
  const origin = xyz(regionOrigin, 'regionOrigin'), render = xyz(renderOrigin, 'renderOrigin');
  const axes = [xyz(east, 'east'), xyz(up, 'up'), xyz(south, 'south')];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    if (Math.abs(dot(axes[i], axes[j]) - Number(i === j)) > 1e-10) throw RangeError('Indexed terrain: orthonormal basis');
  const cross = [axes[0][1] * axes[1][2] - axes[0][2] * axes[1][1],
    axes[0][2] * axes[1][0] - axes[0][0] * axes[1][2], axes[0][0] * axes[1][1] - axes[0][1] * axes[1][0]];
  if (dot(cross, axes[2]) < 1 - 1e-10) throw RangeError('Indexed terrain: handedness');
  const scale = Math.sqrt(Math.max(...axes.map(a => axes.reduce((sum, b) => sum + Math.abs(dot(a, b)), 0))))
    * (1 + 64 * Number.EPSILON);
  const offset = origin.map((x, i) => x - render[i]), count = cells + 1, seen = new Set();
  const positions = new Float32Array(mesh.positions.length);
  let quantizationErrorMeters = 0, constructionErrorMeters = 0;
  for (let i = 0; i < mesh.sourceVertexIds.length; i++) {
    const id = mesh.sourceVertexIds[i], x = id % count, z = Math.floor(id / count), h = mesh.positions[i * 3 + 1];
    if (id >= count ** 2 || seen.has(id) || !Number.isFinite(h) || Math.fround(h) !== h
        || mesh.positions[i * 3] !== x * spacing - cells * spacing / 2
        || mesh.positions[i * 3 + 2] !== z * spacing - cells * spacing / 2) throw Error('Indexed terrain: source-vertex identity');
    seen.add(id);
    const local = [(cellOriginX + x) * spacing, h, (cellOriginZ + z) * spacing];
    const exact = offset.map((o, k) => o + axes[0][k] * local[0] + axes[1][k] * local[1] + axes[2][k] * local[2]);
    positions.set(exact, i * 3);
    if (!exact.every(Number.isFinite) || !positions.subarray(i * 3, i * 3 + 3).every(Number.isFinite))
      throw RangeError('Indexed terrain: position overflow');
    quantizationErrorMeters = Math.max(quantizationErrorMeters,
      Math.hypot(...exact.map((x, k) => positions[i * 3 + k] - x)));
    const magnitude = origin.reduce((sum, x) => sum + Math.abs(x), 0)
      + render.reduce((sum, x) => sum + Math.abs(x), 0) + local.reduce((sum, x) => sum + Math.abs(x), 0);
    constructionErrorMeters = Math.max(constructionErrorMeters, 128 * Number.EPSILON * (magnitude + 1));
  }
  if (!Number.isFinite(constructionErrorMeters)) throw RangeError('Indexed terrain: error overflow');
  for (const index of mesh.indices) if (index >= mesh.sourceVertexIds.length) throw RangeError('Indexed terrain: index');
  const errorMeters = mesh.errorMeters * scale + quantizationErrorMeters + constructionErrorMeters;
  if (!Number.isFinite(errorMeters)) throw RangeError('Indexed terrain: certificate overflow');
  return { positions, indices: mesh.indices.slice(), errorMeters, quantizationErrorMeters,
    constructionErrorMeters, sourceErrorMeters: mesh.errorMeters, linearErrorScale: scale };
}
