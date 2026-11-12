import test from 'node:test';
import assert from 'node:assert/strict';
import { AERIAL_HDR_STATES, verifyAerialRgbStates } from '../tools/verify-aerial-rgb-rhi.mjs';
import { analyzeHdrPair } from '../engine/render/hdr-pair-error.mjs';

function fixture(fail = false) {
  const baseline = Buffer.alloc(8), candidate = Buffer.alloc(8);
  for (let channel = 0; channel < 4; channel++) {
    baseline.writeUInt16LE(0x3c00, channel * 2); candidate.writeUInt16LE(0x3c00, channel * 2);
  }
  if (fail) candidate.writeUInt16LE(0x4000, 0);
  const analysis = analyzeHdrPair({ width: 1, height: 1, bytesPerRow: 8, baseline, candidate });
  return { report: { expectedStates: 12, passed: !fail, states: AERIAL_HDR_STATES.map(name => ({
    name, width: 1, height: 1, bytesPerRow: 8, analysis })) },
  read: async name => name.includes('-baseline.') ? baseline : candidate };
}
test('independent replay validates both accepted and genuinely rejected evidence', async () => {
  for (const fail of [false, true]) {
    const f = fixture(fail), result = await verifyAerialRgbStates(f.report, f.read, { width: 1, height: 1 });
    assert.equal(result.evidenceValid, true); assert.equal(result.hdrAccepted, !fail);
  }
});
test('missing states, fabricated metrics and truncated raw data are not accepted evidence', async () => {
  const f = fixture(); f.report.states[0].name = f.report.states[1].name;
  await assert.rejects(verifyAerialRgbStates(f.report, f.read, { width: 1, height: 1 }));
  const g = fixture(); g.report.states[0] = { ...g.report.states[0], analysis: { status: 'PASS' } };
  await assert.rejects(verifyAerialRgbStates(g.report, g.read, { width: 1, height: 1 }));
  const h = fixture();
  await assert.rejects(verifyAerialRgbStates(h.report, async () => Buffer.alloc(0), { width: 1, height: 1 }));
});
