import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectLiquidSurfaceCoverage } from '../native/tools/liquid-surface-coverage.mjs';

function field(value) {
  const a = new Float32Array(32+8*4);
  a.set([1,1,2,2,2,.5,0,0,0,0,0,1,.25,.5,2,1]);
  for (let i = 0; i < 8; i++) a[32+i*4] = value;
  return a;
}
test('coverage detects a finite but invisible surface without pretending density equals volume', () => {
  const result = inspectLiquidSurfaceCoverage(field(.25));
  assert.equal(result.definitelyEmptySurface,true);
  assert.equal(result.nodesAboveIso,0);
  assert.equal(result.integratedScalarVolumeM3,.0625);
  assert.equal(inspectLiquidSurfaceCoverage(field(1)).integratedScalarVolumeM3,.25);
  assert.equal(inspectLiquidSurfaceCoverage(field(.5)).definitelyEmptySurface,false);
});
test('coverage rejects malformed capacity and collapsed lattices', () => {
  const a = field(1); a[2] = 1024;
  assert.throws(() => inspectLiquidSurfaceCoverage(a), /capacity/);
  const b = field(1); b[8] = 1; b[12] = 1e-9;
  assert.throws(() => inspectLiquidSurfaceCoverage(b), /collapsed/);
});
