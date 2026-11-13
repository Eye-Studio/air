import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadRayTransport } from './helpers/ray-transport.mjs';

test('retained actual GPU consumer uses current loader and preserves control UV', async () => {
  const base = new URL('../docs/evidence/static-primary-consumer-20261113/', import.meta.url);
  const code = await readFile(new URL('consumer.wgsl', base), 'utf8');
  const report = JSON.parse(await readFile(new URL('report.json', base), 'utf8'));
  const h = await loadRayTransport('glass');
  assert.equal(h.builder.functionRange(code, 'loadPrimaryHit').text,
    h.builder.functionRange(h.ray.createRayProGBufferLoadWGSL(), 'loadPrimaryHit').text);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.gamePerformanceAccepted, false);
  assert.match(report.adapter, /D3D12/);
  assert.deepEqual(report.values.slice(0, 16), [.25, .5, .75, .5, 0, 1, 0, 378035168,
    0, 0, .25, 2, 0, 0, 0, -1]);
  assert.deepEqual(report.values.slice(24, 28), [999, -999, .25, 2]);
});
