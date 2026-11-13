import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

test('admitted far raster preserves metre depth and default primary outputs', () => {
  const sha = b => createHash('sha256').update(b).digest('hex');
  const zip = readFileSync(new URL('../docs/evidence/planet-overview-raster-20261113/gpu.zip', import.meta.url));
  assert.equal(sha(zip), 'd522a16f460762455e4f65f15cc4ff59781b16dfd5147097536ace396228ad51');
  const files = unzipSync(zip), read = name => { assert.ok(files[name], name); return Buffer.from(files[name]); };
  for (const path of ['rhi/rigid-primary-pass.mjs', 'rhi/rigid-pro-pass.mjs', 'shaders/webgpu/rigid-primary.mjs', 'engine/render/raster-primary-material.mjs'])
    assert.equal(read('source-' + path.replaceAll('/', '__')).toString().replaceAll('\r\n', '\n'),
      readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  const report = JSON.parse(read('report.json'));
  assert.equal(report.metersPerUnit, 1000); assert.equal(report.lod.selectedId, 'planet-overview');
  assert.ok(report.lod.observations[0].pixelErrorUpper < 1); assert.deepEqual(report.errors, []);
  const clear = read('clear-hit.bin'), occluded = read('occluded-hit.bin');
  assert.equal(clear.length, 512 * 512 * 16); assert.equal(occluded.length, clear.length);
  let coverage = 0, removed = 0;
  for (let i = 0; i < 512 * 512; i++) {
    const a = clear.readFloatLE(i * 16 + 12), b = occluded.readFloatLE(i * 16 + 12);
    if (a > 0) { coverage++; assert.ok(a > 3e8 && a < 4e8); }
    const x = i % 512, y = Math.floor(i / 512), inside = x >= 246 && x < 266 && y >= 246 && y < 266;
    if (inside) { assert.ok(a > 0); assert.equal(b, -1); removed++; }
    else assert.deepEqual(clear.subarray(i * 16, i * 16 + 16), occluded.subarray(i * 16, i * 16 + 16));
  }
  assert.equal(coverage, 46217); assert.equal(removed, 400);
  assert.equal(sha(read('clear.png')), '8056be4fa944066bc965ffb99236e77dc3d1f826979eb02e271c937b1a1bb5ad');
  const previous = unzipSync(readFileSync(new URL('../docs/evidence/rigid-primary-mrt-20261109/gpu.zip', import.meta.url)));
  for (const name of Object.keys(previous).filter(n => n.endsWith('.bin'))) assert.deepEqual(read('default/' + name), Buffer.from(previous[name]), name);
});
