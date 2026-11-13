import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeographicRasterCamera } from '../tools/helpers/geographic-raster-camera.mjs';

test('camera projection agrees with every pixel ray, including rotated frame', async () => {
  const c = Math.cos(.71), s = Math.sin(.71);
  for (const axes of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[c, 0, -s], [0, 1, 0], [s, 0, c]]]) {
    const camera = await createGeographicRasterCamera({ axes });
    const { uniforms: m, rays, size } = camera;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 8;
      const p = [0, 1, 2].map(k => rays[o + k] + 250 * rays[o + 4 + k] + m[28 + k]);
      const clip = [0, 1, 2, 3].map(k => p.reduce((v, a, j) => v + a * m[j * 4 + k], m[12 + k]));
      assert.ok(Math.abs(clip[0] / clip[3] - (2 * (x + .5) / size - 1)) < 2e-6);
      assert.ok(Math.abs(clip[1] / clip[3] - (1 - 2 * (y + .5) / size)) < 2e-6);
      assert.ok(clip[2] / clip[3] > 0 && clip[2] / clip[3] < 1);
    }
    assert.deepEqual(Array.from(m.slice(48, 51)), [0, 0, 0]);
    assert.deepEqual(Array.from(m.slice(44, 47)), [0, 0, 0]);
  }
});

test('invalid and unbounded camera inputs are rejected', async () => {
  const frame = { axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
  for (const options of [{ size: 64 }, { size: 131 }, { height: NaN }, { fov: 180 }])
    await assert.rejects(createGeographicRasterCamera(frame, options), RangeError);
  await assert.rejects(createGeographicRasterCamera({ axes: [[2, 0, 0], [0, 1, 0], [0, 0, 1]] }), RangeError);
  await assert.rejects(createGeographicRasterCamera({ axes: [[1, 0, 0], [0, 1, 0], [0, 0, -1]] }), RangeError);
});
