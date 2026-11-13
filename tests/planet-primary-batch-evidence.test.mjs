import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

test('actual GPU batch reproduces qualified far material/depth raster byte for byte', () => {
  const load = path => unzipSync(readFileSync(new URL('../' + path, import.meta.url)));
  const files = load('docs/evidence/planet-primary-batch-20261113/gpu.zip');
  const old = load('docs/evidence/planet-overview-raster-20261113/gpu.zip');
  for (const name of ['clear-hit.bin', 'clear-albedo.bin', 'occluded-hit.bin', 'occluded-albedo.bin', 'clear.png', 'occluded.png']) {
    assert.ok(files[name]); assert.deepEqual(Buffer.from(files[name]), Buffer.from(old[name]), name);
  }
  for (const path of ['tools/planet-overview-raster-gpu.mjs', 'rhi/primary-surface-batch.mjs']) {
    assert.equal(Buffer.from(files['source-' + path.replaceAll('/', '__')]).toString().replaceAll('\r\n', '\n'),
      readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  }
  const report = JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.route, 'batch'); assert.deepEqual(report.errors, []);
  assert.equal(report.records[0].covered, 46217); assert.equal(report.records[1].covered, 45817);
  assert.equal(report.metersPerUnit, 1000); assert.equal(report.lod.selectedId, 'planet-overview');
});
