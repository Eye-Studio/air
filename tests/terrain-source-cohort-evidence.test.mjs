import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const receipt = JSON.parse(readFileSync(new URL('../docs/evidence/terrain-source-cohort-jolt-20261105.json', import.meta.url)));
test('retained real-Jolt source cohort receipt binds normalized source without claiming GPU/FPS', () => {
  assert.equal(receipt.schema, 1);
  assert.equal(Object.keys(receipt.sourceLfSha256).length, 8);
  for (const [path, hash] of Object.entries(receipt.sourceLfSha256)) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(createHash('sha256').update(source).digest('hex'), hash);
  }
  assert.equal(receipt.metrics.publications, 20);
  assert.equal(receipt.metrics.meshUploads, 21);
  assert.ok(receipt.metrics.maxSurfaceDifferenceMeters < .001);
  assert.ok(receipt.metrics.maxHeightConversionMeters < 1e-4);
  assert.equal(receipt.actualJolt, true);
  assert.equal(receipt.mockedGpuAllocation, true);
  assert.equal(receipt.metrics.actualGpu, false);
  assert.equal(receipt.ordinaryBrowserRenderingAccepted, false);
  assert.equal(receipt.performanceAccepted, false);
});
