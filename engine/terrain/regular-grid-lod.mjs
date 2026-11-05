/**
 * Complete nested regular meshes, not triangle stride sampling. Certificate is
 * positional relative to this owned planar triangle grid, NOT to a radial DEM,
 * its normals, physics authority, seams or relaxed GPU intersection predicates.
 */
export function createRegularGridLods({ cells, spacing, heights } = {}) {
  if (!Number.isInteger(cells) || cells < 1 || cells > 512 || (cells & (cells - 1)) !== 0
      || !Number.isFinite(spacing) || spacing < 1e-6 || cells * spacing > 8192
      || !(heights instanceof Float32Array) || heights.length !== (cells + 1) ** 2)
    throw RangeError('Regular grid LOD: square dyadic local grid required');
  const source = heights.slice(), count = cells + 1;
  let minimum = Infinity, maximum = -Infinity;
  for (const height of source) {
    if (!Number.isFinite(height) || Math.abs(height) > 1e7) throw RangeError('Regular grid LOD: finite bounded height');
    minimum = Math.min(minimum, height); maximum = Math.max(maximum, height);
  }
  // Dyadic weights are exact. Interpolation plus residual uses <=8 rounded
  // operations with intermediates bounded by 5M (M=max|height|). 64 eps (M+1)
  // conservatively exceeds their accumulated absolute forward-error allowance.
  const roundGuard = 64 * Number.EPSILON * (Math.max(Math.abs(minimum), Math.abs(maximum)) + 1);
  const levels = [];
  for (let stride = 1; stride <= cells; stride *= 2) {
    const coarseCells = cells / stride;
    let deviation = 0;
    if (stride > 1) {
      for (let z = 0; z <= cells; z++) for (let x = 0; x <= cells; x++) {
        const ix = Math.min(coarseCells - 1, Math.floor(x / stride));
        const iz = Math.min(coarseCells - 1, Math.floor(z / stride));
        const u = x / stride - ix, v = z / stride - iz;
        const at = iz * stride * count + ix * stride;
        const a = source[at], b = source[at + stride];
        const c = source[at + stride * count], d = source[at + stride * (count + 1)];
        const interpolated = u + v <= 1
          ? a + (b - a) * u + (c - a) * v
          : d + (c - d) * (1 - u) + (b - d) * (1 - v);
        deviation = Math.max(deviation, Math.abs(source[z * count + x] - interpolated));
      }
    }
    // Dyadic [a,c,b]/[b,c,d] coarse triangles are unions of fine triangles.
    // Their height difference is affine on each fine triangle, so extrema occur
    // at fine vertices. Vertical correspondence bounds both Hausdorff directions.
    const errorMeters = stride === 1 ? 0 : Math.max(levels.at(-1).errorMeters, deviation + roundGuard);
    levels.push(Object.freeze({ id: `stride-${stride}`, stride, cells: coarseCells,
      spacing: spacing * stride, triangleCount: 2 * coarseCells ** 2,
      errorMeters, maximumVertexDeviation: deviation }));
  }
  const halfExtent = cells * spacing / 2, centerY = minimum + (maximum - minimum) / 2;
  const radius = Math.hypot(halfExtent, halfExtent, (maximum - minimum) / 2) * (1 + 64 * Number.EPSILON);
  const bounds = Object.freeze({ center: Object.freeze({ x: 0, y: centerY, z: 0 }), radius });

  function copyLevel(id) {
    const level = levels.find(level => level.id === id);
    if (!level) throw RangeError('Regular grid LOD: level ID');
    const coarse = new Float32Array((level.cells + 1) ** 2);
    for (let z = 0; z <= level.cells; z++) for (let x = 0; x <= level.cells; x++)
      coarse[z * (level.cells + 1) + x] = source[z * level.stride * count + x * level.stride];
    return { ...level, halfExtent, topology: 'acb-bcd', heights: coarse };
  }

  return Object.freeze({ levels: Object.freeze(levels), bounds, halfExtent,
    certificate: 'owned-planar-grid-symmetric-position-error', copyLevel });
}
