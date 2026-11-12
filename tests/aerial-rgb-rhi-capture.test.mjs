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

test('persistence failures are observed immediately and preserve the draw failure too', async () => {
  const comparisonError = Error('draw failed'), diskError = Error('disk failed');
  const window = { EngineHDRPairStats: { analyze: () => ({ status: 'PASS' }) } };
  const owner = createAerialRgbRhiCapture({ window, save: async () => { throw diskError; } });
  const rhi = { requestAerialFieldComparison: () => new Promise(() => {}) };
  await assert.rejects(owner.capture('view-ground', rhi, async () => {
    window.EngineHDRPairStats.analyze({ baseline: new Uint8Array(8), candidate: new Uint8Array(8) });
    await new Promise(resolve => setImmediate(resolve));
    throw comparisonError;
  }), error => error instanceof AggregateError && error.errors[0] === comparisonError
    && error.errors.filter(value => value === diskError).length === 2);
  assert.equal((await owner.finish().catch(error => ({ error }))).error instanceof Error, true);
  owner.restore();
});
