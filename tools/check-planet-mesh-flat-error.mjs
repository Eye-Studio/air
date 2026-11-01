import { createPlanetMeshCover } from '../engine/terrain/planet-mesh-cover.mjs';

// A necessary-condition release gate, not a certificate for nonconstant relief.
// A flat canonical planet must not acquire kilometre-deep triangular facets.
const radius = 6371000, budgetMeters = 1;
const cover = createPlanetMeshCover({ generation: 'flat-field-quality-witness',
  radius, relief: { verticalCrs: 3855, sampleHeight: () => 0 }, maxLeaves: 512,
  refine: [{ face: 'pz', level: 16, x: 32768, y: 32768 }] });
let worst = null, triangles = 0, maxPackingErrorMeters = 0;
for (const mesh of cover.meshes) {
  maxPackingErrorMeters = Math.max(maxPackingErrorMeters, mesh.maxPackingErrorMeters);
  const anchor = [mesh.anchor.x, mesh.anchor.y, mesh.anchor.z];
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const centroid = anchor.map((value, axis) => value + (mesh.positions[3 * mesh.indices[index] + axis]
      + mesh.positions[3 * mesh.indices[index + 1] + axis] + mesh.positions[3 * mesh.indices[index + 2] + axis]) / 3);
    const length = Math.hypot(...centroid), radialErrorMeters = radius - length;
    triangles++;
    if (!worst || Math.abs(radialErrorMeters) > Math.abs(worst.radialErrorMeters)) worst = {
      cell: mesh.cell, triangle: index / 3, indices: Array.from(mesh.indices.slice(index, index + 3)),
      radialErrorMeters, latitude: Math.asin(centroid[1] / length) * 180 / Math.PI,
      longitude: Math.atan2(centroid[0], centroid[2]) * 180 / Math.PI,
    };
  }
}
const pass = Math.abs(worst.radialErrorMeters) <= budgetMeters;
console.log(JSON.stringify({ scope: 'CPU packed flat-field necessary condition, not GPU/FPS or full source certification',
  status: pass ? 'PASS' : 'FAIL', radius, budgetMeters, chunks: cover.meshes.length,
  triangles, maxPackingErrorMeters, worst }, null, 2));
process.exitCode = pass ? 0 : 2;
