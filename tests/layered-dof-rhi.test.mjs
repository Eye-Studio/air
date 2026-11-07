import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const section = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start);
  assert.ok(start >= 0 && end > start); return source.slice(start, end);
};
test('ordinary final output encodes DOF before optics, preserves raw HDR and actual eye offsets', () => {
  const events = [], resolved = {}, raw = {}, scratch = {}, depth = {};
  const context = { Math, dofFrameActive: true, dofFrameApplied: false, dofSerial: 81, layeredDof: true, encoder: {}, dofOutputBindGroup: null,
    needsOutputDof: f => f.dofMode > .5 && f.aperture > .0001,
    frame: { dofMode: 3, dofNoiseResample: 1, aperture: .4, focusDist: 2, fov: 60 },
    dofOwner: { encodeView(args) { events.push(['dof', args]); return true; } },
    targets: { getDofTextures: () => ({ depth, color: raw, target: scratch }), getProBufferViews: () => ({}),
      dispatchProRender(...args) { events.push(['finish', args.at(-1)]); } },
    proPipelines: { createDofOutputBindGroup() { events.push(['binding']); return resolved; } },
    proSceneBindGroups: ['left', 'right'], proBufferBindGroups: {},
  };
  vm.runInNewContext(section('    function dispatchFinalOutput(', '    function finishPendingView(') + 'this.finish=dispatchFinalOutput;', context);
  for (const slot of [0, 1]) context.finish({ viewSlot: slot, outputPassId: 'outputDof', viewWidth: 63 + slot * 2, viewHeight: 80, viewOffsetX: slot ? 63 : 0 });
  assert.deepEqual(events.map(e => e[0]), ['dof', 'binding', 'finish', 'dof', 'finish']);
  const calls = events.filter(e => e[0] === 'dof').map(e => e[1]);
  assert.deepEqual(Array.from(calls[1].inputRect), [63, 0, 65, 80]);
  for (const c of calls) { assert.equal(c.color, raw); assert.equal(c.target, scratch); assert.equal(c.seed, 81); }
  for (const e of events.filter(e => e[0] === 'finish')) {
    assert.equal(e[1].outputPassId, 'output'); assert.equal(e[1].outputBindGroup, resolved); assert.equal(e[1].outputOnly, true);
  }
  context.dofFrameActive = false; context.layeredDof = false; events.length = 0;
  context.finish({ viewSlot: 0, outputPassId: 'outputDof', viewWidth: 128, viewHeight: 80 });
  assert.deepEqual(events.map(e => e[0]), ['finish']); assert.equal(events[0][1].outputPassId, 'outputDof');
  assert.equal(events[0][1].outputBindGroup, undefined);
});

test('character and rigid final layers run before the single DOF finish', () => {
  const events = [], context = { encoder: {}, frame: { proCharacterOutput: { viewSlot: 0 }, rasterRigidPending: false },
    characterPass: { draw() { events.push('character'); } },
    targets: { state: {}, copySceneForCharacter() { events.push('snapshot'); } },
    dispatchFinalOutput() { events.push('finish'); }, performance,
  };
  vm.runInNewContext(`this.api=({${section('      drawCharacter(drawState,', '      endFrame()')}});`, context);
  context.api.drawCharacter({}, {}, {});
  assert.deepEqual(events, ['snapshot', 'character', 'finish']); assert.equal(context.frame.proCharacterOutput, null);
  events.length = 0; context.frame.proCharacterOutput = {}; context.frame.rasterRigidPending = true;
  context.api.drawCharacter({}, {}, {}); events.push('rigid');
  vm.runInNewContext(section('    function finishPendingView(', '    return {') + 'this.flush=finishPendingView;', context);
  assert.equal(context.flush(), true); assert.equal(context.flush(), false);
  assert.deepEqual(events, ['snapshot', 'character', 'rigid', 'finish']);
});

test('progressive preview is not deferred; candidate post never applies old Smooth again', () => {
  const match = source.match(/deferOutput: ([\s\S]*?),\s*\/\/ The preliminary image/);
  assert.ok(match);
  const context = { layeredDof: true, frame: {}, core: true, proPipelines: { isCoreReady: () => context.core } };
  vm.runInNewContext(`this.defer=()=>(${match[1]});`, context);
  assert.equal(context.defer(), true); context.core = false; assert.equal(context.defer(), false);
  context.core = true; context.frame.rasterCharacterPending = true; assert.equal(context.defer(), false);
  context.frame.rasterCharacterPending = false; context.frame.rasterRigidPending = true; assert.equal(context.defer(), true);
  const post = source.match(/postUniformData\[10\] = [^;]+;/)[0];
  for (const layeredDof of [false, true]) {
    const host = { layeredDof, postUniformData: new Float32Array(16), frame: { dofMode: 3 } };
    vm.runInNewContext(post, host); assert.equal(host.postUniformData[10], layeredDof ? 0 : 3);
  }
  assert.match(source, /if \(dofOwner && !frame.skipSceneRender\) dofOwner.beginFrame\(\)/);
  assert.match(source, /exposureMeter\?\.encode\(encoder, targets.state.fxColorView/);
  assert.ok(source.indexOf('device.queue.submit([encoder.finish()])') < source.indexOf('dofOwner.afterSubmit()'));
});

test('scene module registration bundles optional sources without starting a device or touching landing', () => {
  const modules = readFileSync(new URL('../env/browser/modules.mjs', import.meta.url), 'utf8');
  for (const name of ['prefilter', 'reduce', 'binned-gather', 'composite']) assert.ok(modules.includes(`ray-dof-${name}.js`));
  assert.match(modules, /window.EngineWebGPUDof=Object.freeze\(\{create:createWebGPUDofOwner\}\)/);
  assert.ok(modules.indexOf('EngineWebGPUDof=') < modules.indexOf('EngineBrowserModules.ready()'));
  assert.doesNotMatch(readFileSync(new URL('../website/landing.mjs', import.meta.url), 'utf8'), /webgpu-dof-owner|ray-dof/);
  const context = { URLSearchParams, location: { search: '?layeredDof=1' } };
  vm.runInNewContext(section('  function layeredDofRequested()', '  function framePerfGpuTimingRequested()') + 'this.requested=layeredDofRequested;', context);
  assert.equal(context.requested(), true); context.location.search = ''; assert.equal(context.requested(), false);
});

test('compare demand includes enabled sides and final output consumes the immutable side optics', () => {
  const presenter = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
  const start = presenter.indexOf('    if (rhi.layeredDofEnabled)'), end = presenter.indexOf('    rhi.beginFrame(baseFrame);', start);
  const host = { rhi: { layeredDofEnabled: true }, compareEnabled: true, enableStereo: false,
    baseFrame: { dofMode: 0, aperture: .4 }, graphicsCompare: { apply(base, side) { return { ...base, dofMode: side === 'right' ? 3 : 0 }; } } };
  vm.runInNewContext(presenter.slice(start, end), host); assert.equal(host.baseFrame.viewDofDemand, true);
  const calls = [], context = { Math, dofFrameActive: true, dofFrameApplied: false, dofSerial: 2, layeredDof: true,
    encoder: {}, frame: { dofMode: 0 }, dofOutputBindGroup: {}, needsOutputDof: f => f.dofMode > .5 && f.aperture > .0001,
    dofOwner: { encodeView(v) { calls.push(v); return true; } },
    targets: { getDofTextures: () => ({}), dispatchProRender() {} }, proPipelines: {}, proSceneBindGroups: [], proBufferBindGroups: {} };
  vm.runInNewContext(section('    function dispatchFinalOutput(', '    function finishPendingView(') + 'this.finish=dispatchFinalOutput;', context);
  const record = { viewSlot: 0, viewWidth: 50, viewHeight: 80, dofEligible: true,
    dof: { dofMode: 3, aperture: .4, focusDist: 2, fov: 60, dofNoiseResample: 0 } };
  context.finish(record); assert.equal(calls.length, 1); assert.equal(calls[0].mode, 3);
  context.finish({ ...record, viewSlot: 1, dof: { ...record.dof, dofMode: 0 } }); assert.equal(calls.length, 1);
  context.finish({ ...record, viewSlot: 2, dofEligible: false }); assert.equal(calls.length, 1);
});

test('wet late-raster views fail closed until source-space attenuation exists', () => {
  const start = source.indexOf('        const dofWaterUnsupported ='), end = source.indexOf('        overlayViews.push(', start);
  assert.ok(start > 0 && end > start);
  for (const [water, actor, expected] of [[false, true, true], [true, true, false], [true, false, true]]) {
    const context = { primaryWater: water, dofFrameActive: true, layeredDof: true, viewSlot: 1, dofViewActive: [], dofExcludedViews: [],
      frame: { dofMode: 3, aperture: .4, rasterCharacterPending: actor }, needsOutputDof: () => true };
    vm.runInNewContext(source.slice(start, end) + 'this.eligible=eligibleDofView;', context);
    assert.equal(context.eligible, expected);
    assert.equal(context.dofExcludedViews.length, expected ? 0 : 1);
    if (!expected) assert.equal(context.dofExcludedViews[0].reason, 'water-source-radiance-pending');
  }
});
