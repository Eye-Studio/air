import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { buildGeographicMeshQueryFixture } from './helpers/geographic-mesh-query-fixture.mjs';
import { createGeographicRasterCamera } from './helpers/geographic-raster-camera.mjs';
import { bruteStaticMesh } from './static-mesh-query-gpu.mjs';
import { buildAdaptiveReliefQueryFixture } from './helpers/adaptive-relief-query-fixture.mjs';

// Diagnostic software interpolation only: not a replacement rasterizer or a
// portable bound on an implementation's subpixel setup arithmetic.
export function interpolateProjectedMesh(mesh, camera, subpixel = 0) {
  if (subpixel !== 0 && subpixel !== 256) throw RangeError('Only unsnapped and diagnostic 8-bit setup supported');
  const { size, uniforms: m } = camera;
  const vertices = Array.from({ length: mesh.positions.length / 3 }, (_, i) => {
    const p = [0, 1, 2].map(k => mesh.positions[i * 3 + k] + m[28 + k]);
    const clip = [0, 1, 2, 3].map(k => p.reduce((v, a, j) => v + a * m[j * 4 + k], m[12 + k]));
    const screen = [(clip[0] / clip[3] + 1) * size / 2, (1 - clip[1] / clip[3]) * size / 2];
    if (subpixel) for (let k = 0; k < 2; k++) screen[k] = Math.round(screen[k] * subpixel) / subpixel;
    return { p, screen, w: clip[3] };
  });
  const distances = new Float64Array(size * size).fill(Infinity);
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map(k => vertices[mesh.indices[t + k]]);
    const [ax, ay] = a.screen, [bx, by] = b.screen, [cx, cy] = c.screen;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= Math.min(size - 1, Math.ceil(Math.max(ay, by, cy))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx))); x++) {
        const u = ((by - cy) * (x + .5 - cx) + (cx - bx) * (y + .5 - cy)) / det;
        const v = ((cy - ay) * (x + .5 - cx) + (ax - cx) * (y + .5 - cy)) / det;
        const w = 1 - u - v;
        if (Math.min(u, v, w) < -1e-10) continue;
        const weights = [u / a.w, v / b.w, w / c.w], sum = weights.reduce((s, n) => s + n, 0);
        const p = [0, 1, 2].map(k => weights.reduce((s, n, j) => s + n * [a, b, c][j].p[k], 0) / sum);
        distances[y * size + x] = Math.min(distances[y * size + x], Math.hypot(...p));
      }
  }
  return distances;
}

export async function run(file, geometry = 'geographic') {
  if (!['geographic', 'adaptive'].includes(geometry)) throw RangeError('Explicit geometry fixture required');
  const adaptive = geometry === 'adaptive' ? buildAdaptiveReliefQueryFixture() : null;
  const fixture = adaptive ? { ...adaptive, frame: adaptive.metadata.frame }
    : await buildGeographicMeshQueryFixture(await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const camera = await createGeographicRasterCamera(fixture.frame), bytes = await readFile(file);
  const { size, rays } = camera, stride = Math.ceil(size * 16 / 256) * 256;
  if (bytes.length !== stride * size) throw RangeError('Unexpected raster payload size');
  const exact = Array.from({ length: size * size }, (_, i) => bruteStaticMesh(fixture.packet, Array.from(rays.subarray(i * 8, i * 8 + 8))).t);
  return [0, 256].map(subpixel => {
    const reconstructed = interpolateProjectedMesh(fixture.renderMeshes[0], camera, subpixel);
    let maxVsRaster = 0, maxVsRay = 0, squared = 0, missing = 0, worstPixel = -1;
    for (let i = 0; i < reconstructed.length; i++) {
      if (!Number.isFinite(reconstructed[i])) { missing++; continue; }
      const actual = bytes.readFloatLE(Math.floor(i / size) * stride + i % size * 16 + 12);
      const residual = Math.abs(actual - reconstructed[i]); squared += residual ** 2;
      if (residual > maxVsRaster) { maxVsRaster = residual; worstPixel = i; }
      maxVsRay = Math.max(maxVsRay, Math.abs(exact[i] - reconstructed[i]));
    }
    return { subpixel, missing, maxVsRaster, rmsVsRaster: Math.sqrt(squared / (size * size - missing)), maxVsRay, worstPixel };
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv[2], process.argv[3]).then(r => console.log(JSON.stringify(r, null, 2))).catch(e => { console.error(e); process.exitCode = 1; });
