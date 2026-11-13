import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

test('actual full RHI primary materials use ready graph, respond to light and restore baseline exactly', () => {
  const files = unzipSync(readFileSync(new URL('../docs/evidence/primary-surface-owned-rhi-20261113/gpu.zip', import.meta.url)));
  const read = name => { assert.ok(files[name], name); return Buffer.from(files[name]); };
  const report = JSON.parse(read('report.json'));
  assert.equal(report.passed, true); assert.equal(report.samplePolicy, 'sequence');
  assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.readiness.reflection.atmosphereReady, true);
  assert.equal(report.route, 'owned');
  assert.equal(report.callbackCount, 0); assert.equal(report.encodedBatches, 0);
  for (const path of Object.keys(report.sourceHashes)) {
    assert.equal(read('source-' + path.replaceAll('/', '__')).toString().replaceAll('\r\n', '\n'),
      readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  }
  for (const name of ['red', 'green', 'material']) assert.ok(report.witnesses[name].changedPixels > 100);
  assert.equal(report.witnesses.repeat.changedPixels, 0);
  assert.ok(report.witnesses.lighting.litChannelSum > report.witnesses.lighting.darkChannelSum);
  for (const suffix of ['rgba', 'hdr.bin']) assert.deepEqual(read('disabled.' + suffix), read('disabled-repeat.' + suffix));
  for (let frame = 0; frame < 10; frame++) {
    const labels = report.passes.filter(p => p.frame === frame).map(p => p.label);
    assert.ok(labels.includes('pro-atmosphere')); assert.equal(labels.includes('pro-resolve'), false);
  }
  assert.equal(read('harness.mjs').toString().replaceAll('\r\n', '\n'),
    readFileSync(new URL('../tools/primary-surface-rhi-gpu.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
});
