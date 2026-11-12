import test from 'node:test';
import assert from 'node:assert/strict';
import { createAerialRgbRhiCapture } from '../tools/helpers/aerial-rgb-rhi-capture.mjs';

function fixture(status = 'PASS') {
  const original = Object.freeze({ analyze: () => ({ status }) }), window = { EngineHDRPairStats: original }, files = new Map();
  const owner = createAerialRgbRhiCapture({ window, save: async (name, bytes) => { files.set(name, bytes); } });
  let resolve;
  const rhi = { requestAerialFieldComparison: () => new Promise(r => { resolve = r; }) };
  const draw = async () => {
    const baseline = new Uint8Array([1, 2]), candidate = new Uint8Array([3, 4]);
    const analysis = window.EngineHDRPairStats.analyze({ baseline, candidate });
    baseline.fill(0); candidate.fill(0);
    resolve({ width: 1, height: 1, bytesPerRow: 8, analysis, metadata: { frame: 1 } });
  };
  return { owner, window, original, files, rhi, draw };
}
test('captures detached real analyzer inputs without changing its decision', async () => {
  const f = fixture('FAIL');
  const result = await f.owner.capture('view-ground', f.rhi, f.draw);
  assert.equal(result.analysis.status, 'FAIL');
  assert.deepEqual([...f.files.get('aerial-view-ground-baseline.hdr.bin')], [1, 2]);
  assert.deepEqual([...f.files.get('aerial-view-ground-candidate.hdr.bin')], [3, 4]);
  assert.equal((await f.owner.finish()).passed, false);
  f.owner.restore(); assert.equal(f.window.EngineHDRPairStats, f.original);
});
test('requires all twelve unique same-frame states before a passing summary', async () => {
  const f = fixture();
  for (let i = 0; i < 12; i++) await f.owner.capture('state-' + i, f.rhi, f.draw);
  assert.equal((await f.owner.finish()).passed, true);
  await assert.rejects(f.owner.capture('state-0', f.rhi, f.draw));
  await assert.rejects(f.owner.capture('../invalid', f.rhi, f.draw));
  f.owner.restore();
});
