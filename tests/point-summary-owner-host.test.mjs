import test from 'node:test';
import assert from 'node:assert/strict';
import { installPointSummaryOwnerHost } from '../tools/candidates/point-summary-owner-host.mjs';
test('QA factory explicitly selects reviewed owner without mutating options or hiding lifetime', () => {
  const device = {}, options = { maxSpheres: 32, globalRelief: true }, window = {};
  let observed;
  const owner = { dispose() {}, prepareGlobalRelief() {}, updateGlobalReliefPointFrame() {} };
  const ownerFactory = { createWebGPUSceneBuffers(d, opts) { observed = { d, opts }; return owner; } };
  const appendPointTraceSummaries = () => {};
  installPointSummaryOwnerHost({ window, ownerFactory, appendPointTraceSummaries });
  window.EngineWebGPUSceneBuffers = { createWebGPUSceneBuffers: () => assert.fail('ordinary factory must not allocate a second owner') };
  assert.equal(window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, options), owner);
  assert.equal(observed.d, device); assert.equal(observed.opts.pointTraceSummary, true);
  assert.equal(options.pointTraceSummary, undefined);
  assert.equal(window.EnginePointTracePacket.appendPointTraceSummaries, appendPointTraceSummaries);
  assert.throws(() => { window.EngineWebGPUSceneBuffers = {}; }, /changed/);
});
