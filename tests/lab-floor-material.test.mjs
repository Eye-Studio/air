import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('browser and the single native texture path use the same calm oak asset', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const app = read('env/browser/app.js');
  const native = read('native/src/gfx/textures.rs');
  assert.match(app, /floor: 'assets\/lab\/floor_smoked_oak\.png'/);
  assert.equal((native.match(/lab\.join\("floor_smoked_oak\.png"\)/g) || []).length, 1);
  const png = readFileSync(new URL('../assets/lab/floor_smoked_oak.png', import.meta.url));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.ok(png.readUInt32BE(16) >= 1024);
  assert.equal(png.readUInt32BE(16), png.readUInt32BE(20));
  assert.match(read('shaders/webgpu/ray-box-materials.js'), /const LAB_FLOOR_TILE = 0\.625;/);
});
