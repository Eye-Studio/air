import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeographicRasterCamera } from '../tools/helpers/geographic-raster-camera.mjs';
import { interpolateProjectedMesh } from '../tools/geographic-raster-residual.mjs';

test('perspective interpolation preserves a known planar metric depth', async () => {
  const camera = await createGeographicRasterCamera({ axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }, { size: 9 });
  const mesh = { positions: new Float32Array([-128, 0, -128, 128, 0, -128, 128, 0, 128, -128, 0, 128]), indices: [0, 2, 1, 0, 3, 2] };
  const exact = interpolateProjectedMesh(mesh, camera);
  for (let i = 0; i < exact.length; i++) {
    const dy = camera.rays[i * 8 + 5];
    assert.ok(Math.abs(exact[i] - 256 / -dy) < .00003);
  }
  assert.ok(Math.abs(exact[40] - 256) < 1e-10);
  const snapped = interpolateProjectedMesh(mesh, camera, 256);
  assert.ok(snapped.every(Number.isFinite));
  assert.throws(() => interpolateProjectedMesh(mesh, camera, 128), RangeError);
});
