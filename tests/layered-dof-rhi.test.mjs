import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const section = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start);
  assert.ok(start >= 0 && end > start); return source.slice(start, end);
};
test('reactive final uses current metadata and per-eye mask, caching only the same mask view', () => {
  const events = [], masks = [{}, {}], sourceBinding = {}, resolved = {}, material = {}, motion = {};
  const context = { Math, dofFrameActive: true, dofFrameApplied: false, dofSerial: 7, layeredDof: true,
    encoder: {}, frame: { dofMode: 3, aperture: .4, focusDist: 2, fov: 60 }, dofOutputBindGroup: null,
    dofReactiveOutputGroups: new Map(), needsOutputDof: () => true,
    dofOwner: { reactive: true, encodeView(v) { events.push(['dof', v]); return true; },
      getReactiveMaskView(slot) { events.push(['mask', slot]); return masks[slot]; } },
    targets: { getProBufferViews: () => ({}), getDofTextures: () => ({ material, motion }),
      dispatchProRender(...args) { events.push(['pass', args.at(-1)]); } },
    proPipelines: { createDofOutputBindGroups: () => ({ source: sourceBinding, output: resolved }),
      createDofReactiveOutputBindGroup(_, mask) { const group = { mask }; events.push(['binding', group]); return group; } },
    proSceneBindGroups: ['left', 'right'], proBufferBindGroups: {} };
  vm.runInNewContext(section('    function dispatchFinalOutput(', '    function finishPendingView(') + 'this.finish=dispatchFinalOutput;', context);
  const record = slot => ({ viewSlot: slot, viewWidth: slot ? 65 : 63, viewHeight: 80, viewOffsetX: slot ? 63 : 0 });
  context.finish(record(1));
  assert.deepEqual(events.map(e => e[0]), ['pass', 'pass', 'dof', 'mask', 'binding', 'pass']);
  assert.deepEqual(events.filter(e => e[0] === 'pass').map(e => e[1].outputPassId),
    ['focusMetadata', 'outputRadiance', 'outputResolvedReactive']);
  const encoded = events.find(e => e[0] === 'dof')[1];
  assert.deepEqual(Array.from(encoded.inputRect), [63, 0, 65, 80]);
  assert.equal(encoded.material, material); assert.equal(encoded.motion, motion);
  assert.equal(events.at(-1)[1].outputBindGroup.mask, masks[1]);
  events.length = 0; context.finish(record(1));
  assert.equal(events.filter(e => e[0] === 'binding').length, 0);
  masks[1] = {}; events.length = 0; context.finish(record(1));
  assert.equal(events.filter(e => e[0] === 'binding').length, 1);
  context.finish(record(0)); assert.equal(context.dofReactiveOutputGroups.size, 2);
  events.length = 0; context.dofFrameActive = false; context.finish(record(1));
  assert.deepEqual(events.map(e => e[0]), ['pass']);
  assert.equal(events[0][1].outputPassId, 'output');
});
test('layered status reports readiness for the actual reactive output bank', () => {
  const calls = [], context = { dofOwner: { reactive: true, getStatus: () => ({ ready: true }) },
    dofFrameApplied: true, layeredDofKernel: 'split', proPipelines: { hasDofRadiance(options) { calls.push(options); return options.reactive; } } };
  vm.runInNewContext('this.api=({' + section('      getLayeredDofStatus()', '      dispose()') + '});', context);
  assert.equal(context.api.getLayeredDofStatus().radianceReady, true);
  assert.equal(calls[0].reactive, true);
});
test('ordinary final output encodes DOF before optics, preserves raw HDR and actual eye offsets', () => {
  const events = [], resolved = {}, sourceBinding = {}, corrected = {}, scratch = {}, depth = {};
  const context = { Math, dofFrameActive: true, dofFrameApplied: false, dofSerial: 81, layeredDof: true, encoder: {}, dofOutputBindGroup: null,
    needsOutputDof: f => f.dofMode > .5 && f.aperture > .0001,
    frame: { dofMode: 3, dofNoiseResample: 1, aperture: .4, focusDist: 2, fov: 60 },
    dofOwner: { encodeView(args) { events.push(['dof', args]); return true; } },
    targets: { getDofTextures: () => ({ depth, color: corrected, target: scratch }), getProBufferViews: () => ({}),
      dispatchProRender(...args) { events.push(['finish', args.at(-1)]); } },
    proPipelines: { createDofOutputBindGroups() { events.push(['binding']); return { source: sourceBinding, output: resolved }; } },
    proSceneBindGroups: ['left', 'right'], proBufferBindGroups: {},
  };
  vm.runInNewContext(section('    function dispatchFinalOutput(', '    function finishPendingView(') + 'this.finish=dispatchFinalOutput;', context);
  for (const slot of [0, 1]) context.finish({ viewSlot: slot, outputPassId: 'outputDof', viewWidth: 63 + slot * 2, viewHeight: 80, viewOffsetX: slot ? 63 : 0 });
  assert.deepEqual(events.map(e => e[0]), ['binding', 'finish', 'dof', 'finish', 'finish', 'dof', 'finish']);
  const calls = events.filter(e => e[0] === 'dof').map(e => e[1]);
  assert.deepEqual(Array.from(calls[1].inputRect), [63, 0, 65, 80]);
  for (const c of calls) { assert.equal(c.color, corrected); assert.equal(c.target, scratch); assert.equal(c.seed, 81); }
  for (const e of events.filter(e => e[0] === 'finish')) {
    const pre = e[1].outputPassId === 'outputRadiance';
    assert.ok(pre || e[1].outputPassId === 'outputResolved');
    assert.equal(e[1].outputBindGroup, pre ? sourceBinding : resolved); assert.equal(e[1].outputOnly, true);
  }
  context.dofFrameActive = false; context.layeredDof = false; events.length = 0;
  context.finish({ viewSlot: 0, outputPassId: 'outputDof', viewWidth: 128, viewHeight: 80 });
  assert.deepEqual(events.map(e => e[0]), ['finish']); assert.equal(events[0][1].outputPassId, 'outputDof');
  assert.equal(events[0][1].outputBindGroup, undefined);
});

test('character and rigid final layers run before the single DOF finish', () => {
  const events = [], context = { encoder: {}, dofMotionCut: false, frame: { proCharacterOutput: { viewSlot: 0 }, rasterRigidPending: false },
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
    const host = { layeredDof, opticalViewTicket: null, postUniformData: new Float32Array(16), frame: { dofMode: 3 } };
    vm.runInNewContext(post, host); assert.equal(host.postUniformData[10], layeredDof ? 0 : 3);
  }
  assert.match(source, /if \(dofOwner && !frame.skipSceneRender\) dofOwner.beginFrame\(\)/);
  assert.match(source, /exposureMeter\?\.encode\(encoder, opticalViewTicket\?\.output.createView\(\) \?\? targets.state.fxColorView/);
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
  vm.runInNewContext('this.kernel=layeredDofKernelRequested;', context);
  assert.equal(context.kernel(), 'binned');
  context.location.search = '?layeredDof=disc';
  assert.equal(context.requested(), true); assert.equal(context.kernel(), 'disc');
  context.location.search = '?layeredDof=coherent';
  assert.equal(context.requested(), true); assert.equal(context.kernel(), 'coherent');
  context.location.search = '?layeredDof=split';
  assert.equal(context.requested(), true); assert.equal(context.kernel(), 'split');
  context.location.search = '?layeredDof=1'; assert.equal(context.kernel(), 'binned');
});

test('compare demand includes enabled sides and final output consumes the immutable side optics', () => {
  const presenter = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
  const start = presenter.indexOf('    if (rhi.layeredDofEnabled)'), end = presenter.indexOf('    try {', start);
  const host = { rhi: { layeredDofEnabled: true }, compareEnabled: true, enableStereo: false,
    baseFrame: { dofMode: 0, aperture: .4 }, graphicsCompare: { apply(base, side) { return { ...base, dofMode: side === 'right' ? 3 : 0 }; } } };
  vm.runInNewContext(presenter.slice(start, end), host); assert.equal(host.baseFrame.viewDofDemand, true);
  const calls = [], context = { Math, dofFrameActive: true, dofFrameApplied: false, dofSerial: 2, layeredDof: true,
    encoder: {}, frame: { dofMode: 0 }, dofOutputBindGroup: { source: {}, output: {} }, needsOutputDof: f => f.dofMode > .5 && f.aperture > .0001,
    dofOwner: { encodeView(v) { calls.push(v); return true; } },
    targets: { getDofTextures: () => ({}), dispatchProRender() {} }, proPipelines: {}, proSceneBindGroups: [], proBufferBindGroups: {} };
  vm.runInNewContext(section('    function dispatchFinalOutput(', '    function finishPendingView(') + 'this.finish=dispatchFinalOutput;', context);
  const record = { viewSlot: 0, viewWidth: 50, viewHeight: 80, dofEligible: true,
    dof: { dofMode: 3, aperture: .4, focusDist: 2, fov: 60, dofNoiseResample: 0 } };
  context.finish(record); assert.equal(calls.length, 1); assert.equal(calls[0].mode, 3);
  context.finish({ ...record, viewSlot: 1, dof: { ...record.dof, dofMode: 0 } }); assert.equal(calls.length, 1);
  context.finish({ ...record, viewSlot: 2, dofEligible: false }); assert.equal(calls.length, 1);
});

test('wet late-raster views retain DOF eligibility after source-space correction', () => {
  const start = source.indexOf('        const eligibleDofView ='), end = source.indexOf('        overlayViews.push(', start);
  assert.ok(start > 0 && end > start);
  for (const [water, actor, expected] of [[false, true, true], [true, true, true], [true, false, true]]) {
    const context = { primaryWater: water, dofFrameActive: true, layeredDof: true, viewSlot: 1, dofViewActive: [],
      frame: { dofMode: 3, aperture: .4, rasterCharacterPending: actor }, needsOutputDof: () => true };
    vm.runInNewContext(source.slice(start, end) + 'this.eligible=eligibleDofView;', context);
    assert.equal(context.eligible, expected);
  }
});

test('source and final output bindings cannot overwrite raw exposure HDR', () => {
  const pipeline = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  const start = pipeline.indexOf('    function createDofOutputBindGroups('), end = pipeline.indexOf('    function validateSpecularBypass', start);
  assert.ok(start > 0 && end > start);
  const descriptors = [], views = { fxColorView: {}, fxScratchView: {}, fxTempView: {}, sceneOutView: {}, focusOutView: {} };
  const context = { device: { createBindGroup(d) { descriptors.push(d); return d; } },
    proBufferLayouts: { finish: {} }, PRO_BUFFER_BINDINGS: { finish: [0, 1, 2, 3, 5, 6, 7] },
    PRO_BUFFER_VIEW_KEYS: ['h0', 'h1', 'h2', 'h3', 'lit', 'fxColorView', 'sceneOutView', 'focusOutView'] };
  vm.runInNewContext(pipeline.slice(start, end) + 'this.create=createDofOutputBindGroups;', context);
  context.create(views);
  const binding = (index, slot) => descriptors[index].entries.find(e => e.binding === slot).resource;
  assert.equal(binding(0, 5), views.fxColorView); assert.equal(binding(0, 6), views.fxScratchView);
  assert.equal(binding(1, 5), views.fxTempView); assert.equal(binding(1, 6), views.sceneOutView);
  assert.equal(binding(1, 7), views.focusOutView);
});

test('turning DOF off while source pipeline compiles stops the next stage', async () => {
  const pipeline = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  const start = pipeline.indexOf('      prepareDofRadiance('), end = pipeline.indexOf('      hasDofRadiance(', start);
  assert.ok(start > 0 && end > start);
  const calls = []; let wanted = true;
  const context = { foregroundScope: work => work(), compilePass: async id => { calls.push(id); wanted = false; } };
  vm.runInNewContext('this.api=({' + pipeline.slice(start, end) + '});', context);
  await context.api.prepareDofRadiance(() => false); assert.deepEqual(calls, []);
  await context.api.prepareDofRadiance(() => wanted); assert.deepEqual(calls, ['outputRadiance']);
});

test('cloud bank publication precedes DOF readiness and cold replacement falls back', () => {
  const begin = source.slice(source.indexOf('      beginFrame(nextFrame)'), source.indexOf('      drawView(view)'));
  assert.ok(begin.indexOf('publishCloudTransport()') >= 0);
  assert.ok(begin.indexOf('updateDofDemand();') > begin.indexOf('publishCloudTransport()'));
  assert.ok(begin.indexOf('updateDofDemand();') > begin.indexOf('publishCore()'));
  let ready = true; const requests = [];
  const context = { frame: { dofMode: 3, aperture: .4 }, needsOutputDof: () => true,
    dofOwner: { getStatus: () => ({ ready: true }) }, proPipelines: { isCoreReady: () => true, hasDofRadiance: () => ready },
    dofFrameActive: false, dofDemand: false, dofFailureReported: false, lastDofActive: false,
    dofSerial: 0, dofFrameApplied: false, disposed: false,
    ensureOutputDofPipeline: () => { requests.push('prepare'); return Promise.resolve(); } };
  vm.runInNewContext(section('    function updateDofDemand()', '    function dispatchFinalOutput(') + 'this.update=updateDofDemand;', context);
  context.update(); assert.equal(context.dofFrameActive, true);
  ready = false; context.frame.frameAlpha = .1; context.frame.resetMotionBlur = false;
  context.update(); assert.equal(context.dofFrameActive, false); assert.equal(context.frame.frameAlpha, 1);
  assert.equal(context.frame.resetMotionBlur, true); assert.deepEqual(requests, ['prepare']);
  ready = true; context.update(); assert.equal(context.dofFrameActive, true);
});
