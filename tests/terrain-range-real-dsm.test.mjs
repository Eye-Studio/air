import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { prepareHeightRangeQuery } from '../engine/terrain/height-range-query.mjs';
import { boundBilinearHeightRange, boundPointField } from '../engine/terrain/point-field-range.mjs';

const source = new URL('../assets/world/terrain/copernicus-dem-30m/windows/Copernicus_DSM_COG_10_N55_00_E037_00_DEM/1232-644-513.bin', import.meta.url);
test('verified real DSM ranges compose without changing original heights or claiming new resolution', {
  skip: !existsSync(source) ? 'Verified real DSM asset unavailable' : false,
}, () => {
  const bytes = readFileSync(source);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a');
  assert.equal(bytes.length, 513 * 513 * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nodes = Float32Array.from({ length: 513 * 513 }, (_, i) => view.getFloat32(i * 4, true));
  const before = new Uint32Array(nodes.buffer).slice();
  const query = prepareHeightRangeQuery(buildHeightRangePyramid(nodes, 513, 513), 513, 513);
  for (let i = 0; i < 48; i++) {
    const x = i * 73 % 512, y = i * 31 % 512;
    const maxX = Math.min(512, x + 1 + i * 7 % 80), maxY = Math.min(512, y + 1 + i * 11 % 80);
    const range = query({ minX: x, minY: y, maxX, maxY });
    let low = Infinity, high = -Infinity;
    for (let yy = y; yy <= maxY; yy++) for (let xx = x; xx <= maxX; xx++) {
      low = Math.min(low, nodes[yy * 513 + xx]); high = Math.max(high, nodes[yy * 513 + xx]);
    }
    assert.equal(range.min, low); assert.equal(range.max, high);
    const sampled = boundBilinearHeightRange([range.min, range.max]);
    const field = boundPointField({ radialAltitude: [0, 1000], parent: [100, 100], actor: sampled,
      actorWeight: [0, 1] });
    for (const height of [100, low, high]) {
      assert.ok(height >= field.height[0] && height <= field.height[1]);
      assert.ok(-height >= field.field[0] && 1000 - height <= field.field[1]);
    }
  }
  assert.deepEqual(new Uint32Array(nodes.buffer), before);
});
