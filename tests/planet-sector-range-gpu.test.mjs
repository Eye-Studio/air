import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetSectorRangeFixture, verifyPlanetSectorRangeReport } from '../tools/planet-sector-range-gpu-fixture.mjs';
import { createPlanetSectorRangeConsumerWGSL } from '../shaders/webgpu/planet-sector-range.mjs';

const input = new URL('../docs/evidence/planet-sector-field-gpu-2026-11-01/captured-input/', import.meta.url);
test('paired fixture keeps entry annotations and independent current root arms, with down/sun rows', async () => {
  const { fileURLToPath } = await import('node:url');
  const data = await createPlanetSectorRangeFixture(fileURLToPath(input));
  const fixture = JSON.parse(data.files['fixture.json']);
  for (const code of [fixture.code, fixture.comparisonCode]) {
    assert.match(code, /@compute @workgroup_size\(32\)\s*fn sectorRangeMain\(/);
    assert.match(code, /if\(id.x>=6950u\)\{return;\}\s*let row=id.x\/2u/);
    assert.match(code, /let leaf=singlePointNumericLeaves\[row\]/);
    assert.match(code, /if\(row>=3418u\)/);
    assert.match(code, /if\(id.x%2u==1u\)/);
  }
  assert.doesNotMatch(fixture.code, /fn intersectGlobalReliefSectorDistance\(/);
  assert.match(fixture.comparisonCode, /fn intersectGlobalReliefSectorDistance\(/);
  assert.match(fixture.comparisonCode, /let root=intersectGlobalReliefSectorDistance/);
  assert.match(fixture.code, /let root=intersectGlobalReliefDistance/);
  assert.equal(data.reference.count, 6950);
  const omitted = await createPlanetSectorRangeFixture(fileURLToPath(input), { omitConsumer: true });
  assert.match(JSON.parse(omitted.files['fixture.json']).comparisonCode, /let root=-1.0/);
});

function report() {
  const view = new DataView(new ArrayBuffer(4)), word = value => { view.setFloat32(0, value, true); return view.getUint32(0, true); };
  const words = [];
  for (const [row, root] of [20, -1].entries()) words.push(...[root, 0, 300, 1, 0, 1, 0, 0, 0, 1, 0, 0].map(word), row, 1, 0, 0x53524731);
  return { status: 'PASS', errors: [], completionRecords: 2, words, comparisonWords: [...words],
    timing: { samples: 16, batch: 8, rawMs: [new Array(16).fill(8), new Array(16).fill(16)], medianPerDispatchMs: [1, 2] } };
}
test('paired range verifier keeps exact numeric gate separate from actual GPU cost', () => {
  const p = report(), reference = { count: 2, scope: 'synthetic verifier test only' };
  const good = verifyPlanetSectorRangeReport(p, reference);
  assert.equal(good.numeric, 'PASS'); assert.equal(good.candidateRatio, 2);
  assert.equal(good.status, 'FAIL'); assert.equal(good.kernelCost, 'FAIL');
  assert.equal(good.baselineResidualGate.startsWith('FAIL'), true);
  const changed = structuredClone(p); changed.comparisonWords[0]++;
  assert.equal(verifyPlanetSectorRangeReport(changed, reference).numeric, 'FAIL');
  const omitted = structuredClone(p); omitted.comparisonWords[0] = omitted.words[16];
  assert.equal(verifyPlanetSectorRangeReport(omitted, reference).numeric, 'FAIL');
  for (const mutate of [r => { r.comparisonWords[15] = 0; }, r => { r.timing.rawMs[0].pop(); }, r => { r.words[0] = -1; },
    r => { delete r.timing.rawMs; }, r => { r.timing.rawMs = []; }, r => { r.timing.rawMs[0][0] = -1; },
    r => { r.timing.rawMs[0][0] = null; }, r => { r.timing.medianPerDispatchMs[0] = .1; }]) {
    const broken = structuredClone(p); mutate(broken); assert.throws(() => verifyPlanetSectorRangeReport(broken, reference));
  }
});
test('consumer keeps bounded storage, conservative fallback and unmodified canonical callback', () => {
  const source = createPlanetSectorRangeConsumerWGSL();
  assert.match(source, /array<vec2f, 32>/); assert.match(source, /count == 32u/);
  assert.match(source, /CUBE_SECTOR_UNKNOWN/);
  assert.equal([...source.matchAll(/return intersectGlobalReliefDistance\(ro, rd, minT, maxT\)/g)].length, 2);
  assert.match(source, /ranges\[index\] = ranges\[count\]; index = 0u/);
  assert.match(source, /ranges\[index\].x < ranges\[nearest\].x/);
  assert.doesNotMatch(source, /fn globalReliefField|fn globalReliefNormal/);
});
