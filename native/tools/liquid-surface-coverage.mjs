/** Diagnostic integral of the actual continuous trilinear field, not a fluid solver. */
export function inspectLiquidSurfaceCoverage(field) {
  if (!(field instanceof Float32Array) || field.length < 32 || !field.every(Number.isFinite)
    || field[0] !== 1 || field[1] !== 1 || !(field[5] > 0)) throw new TypeError('coverage needs enabled finite GPU field');
  const dims = Array.from(field.slice(2,5));
  if (dims.some(n => !Number.isInteger(n) || n < 2 || n > 1024)) throw new RangeError('coverage dimensions');
  const count = dims.reduce((n,k) => n*k,1);
  if (count > 1048576 || field.length < 32 + count*4) throw new RangeError('coverage node capacity');
  const weights = dims.map((n,k) => {
    const origin = field[8+k], step = field[12+k];
    if (!(step > 0)) throw new RangeError('coverage spacing');
    const axis = Array.from({ length: n }, (_,i) => Math.fround(origin + Math.fround(step*i)));
    if (axis.some((v,i) => i && !(v > axis[i-1]))) throw new RangeError('coverage collapsed lattice');
    return axis.map((v,i) => ((i === n-1 ? v : axis[i+1]) - (i === 0 ? v : axis[i-1])) / 2);
  });
  let maximumDensity = -Infinity, nodesAboveIso = 0, integratedScalarVolumeM3 = 0;
  const [nx,ny,nz] = dims;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const value = field[32 + ((z*ny+y)*nx+x)*4];
    maximumDensity = Math.max(maximumDensity,value);
    if (value > field[5]) nodesAboveIso++;
    integratedScalarVolumeM3 += value * weights[0][x] * weights[1][y] * weights[2][z];
  }
  // Trilinear interpolation is a convex combination of corner values.
  return { nodeCount: count, isoLevel: field[5], maximumDensity, nodesAboveIso,
    definitelyEmptySurface: maximumDensity < field[5], integratedScalarVolumeM3 };
}
