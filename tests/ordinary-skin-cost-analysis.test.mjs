import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOrdinarySkinCost } from '../tools/ordinary-skin-cost-analysis.mjs';

const constant = value => ({ count: 120, median: value, p95: value });
function fixture() {
  return [false, true, false].map(gpu => {
    const passes = Object.fromEntries(['pro-trace', 'direct-tiled-light-transport', 'specular-tiled-light-transport',
      'aerial-field-produce', 'aerial-field-resolve', 'pro-output', 'post-pass-0',
      ...(gpu ? ['character skin', 'character-shadow-refit'] : [])].map(key => [key, constant(1)]));
    const s = { visibilityState: 'visible', documentFocused: true, gpuCapability: { available: true }, gpuPassTruncated: false,
      fgSkipCount: 0, throttledCount: 0, backgroundSkipCount: 0, uploadBusyCount: 0, sceneFrameCount: 500, characterRasterViews: 400,
      cpuTotal: constant(gpu ? 5 : 10), gpuFrame: constant(20), sceneInterval: constant(gpu ? 27 : 35),
      cpuCharacterPresent: { upload: constant(gpu ? 0 : .5) },
      cpuShadowBvh: gpu ? { count: 0, median: null, p95: null } : constant(2), gpuPasses: passes };
    s.samples = Object.fromEntries(['cpuTotal', 'gpuFrame', 'sceneInterval', 'cpuShadowBvh'].map(key => [key, Array(s[key].count).fill(s[key].median)]));
    s.samples.gpuPasses = Object.fromEntries(Object.entries(passes).map(([key, value]) => [key, Array(120).fill(value.median)]));
    return { frames: 240, snapshot: s };
  });
}

test('combined GPU pose cost can pass without granting image/default/FPS acceptance', () => {
  const result = analyzeOrdinarySkinCost(fixture());
  assert.equal(result.costGatePassed, true);
  assert.equal(result.movingImageAccepted, false); assert.equal(result.stereoAccepted, false);
  assert.equal(result.fallbackImageAccepted, false); assert.equal(result.defaultAccepted, false);
  assert.equal(result.foregroundFpsAccepted, false);
});
test('fixed GPU guard rejects CPU gains with a more expensive encoder', () => {
  const reports = fixture(), s = reports[1].snapshot;
  s.gpuFrame = constant(20.5); s.samples.gpuFrame.fill(20.5);
  const result = analyzeOrdinarySkinCost(reports);
  assert.equal(result.gates.cpuMedian, true); assert.equal(result.gates.gpuMedian, false);
  assert.equal(result.costGatePassed, false);
});
test('incomplete, instrumentally inert, skipped or mismatched raw reports reject', () => {
  for (const edit of [
    r => { r[1].snapshot.samples.gpuFrame.pop(); },
    r => { r[1].snapshot.samples.cpuTotal[0] = NaN; },
    r => { r[1].snapshot.gpuFrame.median += 1; },
    r => { delete r[1].snapshot.gpuPasses['character skin']; },
    r => { r[1].snapshot.cpuCharacterPresent.upload.median = .1; },
    r => { r[0].snapshot.cpuCharacterPresent.upload.median = 0; },
    r => { r[0].snapshot.backgroundSkipCount = 1; },
    r => { r[2].frames = 239; },
  ]) {
    const reports = fixture(); edit(reports); assert.throws(() => analyzeOrdinarySkinCost(reports));
  }
});
