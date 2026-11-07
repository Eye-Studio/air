import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createDofHistoryGuard } from '../engine/render/dof-history.mjs';

const optics = (more = {}) => ({ enabled: true, mode: 3, apertureDiameter: 0.06,
  focusDistance: 6, fov: 60, rect: [0, 0, 129, 81], ...more });
function observe(guard, value, { realFrame = true, key = 'eye', submit = true } = {}) {
  guard.beginFrame({ realFrame }); const changed = guard.observeView(key, value);
  if (submit) guard.afterSubmit(); else guard.discardFrame(); return changed;
}

test('focus, aperture, FOV, mode and rectangle changes cut; stable GPU-effective values do not', () => {
  const guard = createDofHistoryGuard();
  assert.equal(observe(guard, optics()), true);
  assert.equal(observe(guard, optics()), false);
  assert.equal(observe(guard, optics({ focusDistance: 6 + 1e-12, apertureDiameter: .06 + 1e-12, fov: 60 + 1e-12 })), false);
  for (const change of [{ focusDistance: 6.25 }, { apertureDiameter: .08 }, { fov: 61 }, { mode: 2 },
    { rect: [129, 0, 129, 81] }, { rect: [129, 0, 131, 81] }]) {
    assert.equal(observe(guard, optics(change)), true);
    assert.equal(observe(guard, optics(change)), false);
    observe(guard, optics());
  }
});

test('Off does not reset on stable frames or irrelevant optics changes; activation transitions do', () => {
  const guard = createDofHistoryGuard();
  assert.equal(observe(guard, optics({ mode: 0 })), false);
  assert.equal(observe(guard, optics({ mode: 0, focusDistance: 100, fov: 90 })), false);
  assert.equal(observe(guard, optics()), true);
  assert.equal(observe(guard, optics({ apertureDiameter: 0 })), true);
  assert.equal(observe(guard, optics({ apertureDiameter: 0, focusDistance: 100 })), false);
  assert.equal(observe(guard, optics({ enabled: false })), false);
  assert.equal(observe(guard, optics()), true);
});

test('generated and abandoned frames do not advance cache; resize and reentry invalidate', () => {
  const guard = createDofHistoryGuard(); observe(guard, optics());
  assert.equal(observe(guard, optics({ focusDistance: 20 }), { realFrame: false }), false);
  assert.equal(observe(guard, optics()), false);
  assert.equal(observe(guard, optics({ focusDistance: 20 }), { submit: false }), true);
  assert.equal(observe(guard, optics({ focusDistance: 20 })), true);
  assert.equal(observe(guard, optics({ focusDistance: 20 })), false);
  guard.clear(); assert.equal(observe(guard, optics({ focusDistance: 20 })), true);
  guard.beginFrame(); guard.afterSubmit();
  assert.equal(observe(guard, optics({ focusDistance: 20 })), true, 'A disappeared view must not reuse old optical history');
});

test('per-view snapshots are independent owned copies and malformed state fails closed', () => {
  const guard = createDofHistoryGuard(), left = optics(), right = optics({ rect: [129, 0, 129, 81], mode: 0 });
  guard.beginFrame(); assert.equal(guard.observeView('left', left), true); assert.equal(guard.observeView('right', right), false);
  left.rect[0] = 9; guard.afterSubmit();
  guard.beginFrame(); assert.equal(guard.observeView('left', optics()), false);
  assert.equal(guard.observeView('right', optics({ rect: [129, 0, 129, 81] })), true); guard.afterSubmit();
  assert.throws(() => guard.observeView('left', optics()), /not open/);
  assert.throws(() => guard.beginFrame({ realFrame: 1 }), /boolean/);
  for (const change of [{ mode: NaN }, { mode: 4 }, { apertureDiameter: -1 }, { focusDistance: 0 },
    { focusDistance: Number.MIN_VALUE }, { fov: 180 }, { rect: Array(4) }, { rect: [0, 0, 0, 81] }]) {
    guard.beginFrame(); assert.throws(() => guard.observeView('eye', optics(change))); guard.discardFrame();
  }
  guard.beginFrame(); guard.observeView('eye', optics());
  assert.throws(() => guard.observeView('eye', optics()), /twice/);
  assert.throws(() => guard.beginFrame(), /already open/); guard.discardFrame();
});

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
test('actual drawView cut precedes uniform upload, preserves host motion snapshots and latches compare reset', () => {
  const start = source.indexOf('        const viewSlot = targets.nextViewSlot');
  const endToken = '          terrainTileUniform: sceneTextures.terrainTileUniform,\n        });';
  const end = source.indexOf(endToken, start) + endToken.length;
  assert.ok(start > 0 && end >= start + endToken.length);
  const guard = createDofHistoryGuard();
  const uploads = [], context = { dofHistory: guard, dofMotionCut: false, dofOpticalFrameCut: false,
    dofFrameActive: true, layeredDof: true, needsOutputDof: frame => frame.dofMode > .5 && frame.aperture > .0001,
    targets: { nextViewSlot: () => 0, state: { targetWidth: 258, targetHeight: 81 } }, uniformBuffers: [{}],
    dofViewActive: [], overlayViews: [], device: {}, viewCameraBasis: {}, uniformData: new Float32Array(128), sceneTextures: {},
    writeWebGPUUniforms: args => uploads.push({ alpha: args.frame.frameAlpha, reset: args.frame.resetMotionBlur, view: args.view }),
    frame: { dofMode: 3, aperture: .06, focusDist: 6, fov: 60, frameAlpha: .2, resetMotionBlur: false },
  };
  vm.runInNewContext('this.draw = function(view) {\n' + source.slice(start, end) + '\n};', context);
  const previous = { valid: 1, camPos: { x: 2, y: 0, z: 0 } };
  const left = { viewId: 'left', width: 129, height: 81, eyeOffsetX: 0, prevMotion: previous };
  const right = { ...left, viewId: 'right', eyeOffsetX: 129 };
  for (const changed of [false, true]) {
    guard.beginFrame(); context.dofOpticalFrameCut = false;
    context.frame = { ...context.frame, focusDist: changed ? 7 : 6, frameAlpha: .2, resetMotionBlur: false };
    context.draw(left);
    assert.equal(uploads.at(-1).alpha, 1); assert.equal(uploads.at(-1).reset, true);
    assert.equal(uploads.at(-1).view.prevMotion.valid, 0); assert.equal(previous.valid, 1);
    // Simulate compare applying its base packet, with the right side unchanged.
    context.frame = { ...context.frame, focusDist: 6, frameAlpha: .2, resetMotionBlur: false };
    context.draw(right);
    assert.equal(uploads.at(-1).alpha, 1); assert.equal(uploads.at(-1).reset, true);
    if (changed) assert.equal(uploads.at(-1).view.prevMotion.valid, 1);
    guard.afterSubmit();
  }
});

test('ordinary registration and submission/discard wiring preserve pending optics and generated frames', () => {
  const modules = readFileSync(new URL('../env/browser/modules.mjs', import.meta.url), 'utf8');
  assert.match(modules, /EngineDofHistory=Object\.freeze\(\{create:createDofHistoryGuard\}\)/);
  assert.match(source, /dofHistory\.beginFrame\(\{ realFrame: !frame\.skipSceneRender \}\)/);
  assert.match(source, /if \(dofMotionCut\) drawState = \{ \.\.\.drawState, motionValid: false \}/);
  const submit = source.indexOf('device.queue.submit([encoder.finish()])');
  assert.ok(source.indexOf('dofHistory.afterSubmit()', submit) > submit);
  assert.match(source.slice(submit, source.indexOf('dofHistory.afterSubmit()', submit)), /dofHistory\.discardFrame\(\)/);
  assert.match(source, /dofViewActive\.length = 0;\s*dofHistory\.clear\(\)/);
  assert.match(source, /dof: layeredDof \? \{ dofMode: frame\.dofMode, dofNoiseResample: frame\.dofNoiseResample,\s*aperture: frame\.aperture, focusDist: frame\.focusDist, fov: frame\.fov \}/);
});

test('legacy DOF history tracks actual ready output, not a request still showing the sharp fallback', () => {
  const start = source.indexOf('        const viewSlot = targets.nextViewSlot');
  const end = source.indexOf('        const eligibleDofView =', start);
  const guard = createDofHistoryGuard(); let ready = false, core = false;
  const context = { Math, dofHistory: guard, dofMotionCut: false, dofOpticalFrameCut: false,
    layeredDof: false, dofFrameActive: false, uniformBuffers: [{}], needsOutputDof: () => true,
    targets: { nextViewSlot: () => 0, state: { targetWidth: 64, targetHeight: 64 } },
    proPipelines: { isCoreReady: () => core, hasOutputDof: () => ready },
    frame: { dofMode: 3, aperture: .4, focusDist: 2, fov: 60, frameAlpha: .2 },
  };
  vm.runInNewContext('this.draw=function(view){' + source.slice(start, end) + '};', context);
  for (const [nextCore, nextReady, cut] of [[false, false, false], [true, false, false],
    [true, true, true], [true, true, false], [true, false, true]]) {
    core = nextCore; ready = nextReady; guard.beginFrame(); context.dofOpticalFrameCut = false;
    context.frame.frameAlpha = .2; context.frame.resetMotionBlur = false;
    context.draw({}); assert.equal(context.dofMotionCut, cut);
    assert.equal(context.frame.frameAlpha, cut ? 1 : .2); guard.afterSubmit();
  }
});

test('QA query selection adds area while preserving Off, query1 binned and disc', () => {
  const start = source.indexOf('  function layeredDofRequested()');
  const end = source.indexOf('  function framePerfGpuTimingRequested()', start);
  assert.ok(start > 0 && end > start);
  for (const [query, enabled, kernel] of [['', false, 'binned'], ['?layeredDof=0', false, 'binned'],
    ['?layeredDof=1', true, 'binned'], ['?layeredDof=disc', true, 'disc'],
    ['?layeredDof=area', true, 'area'], ['?layeredDof=bogus', false, 'binned']]) {
    const context = { URLSearchParams, location: { search: query } };
    vm.runInNewContext(source.slice(start, end) + '\nthis.enabled=layeredDofRequested();this.kernel=layeredDofKernelRequested();', context);
    assert.equal(context.enabled, enabled); assert.equal(context.kernel, kernel);
  }
  assert.match(source, /\['binned', 'disc', 'area', 'coherent'\]\.includes\(layeredDofKernel\)/);
  const modules = readFileSync(new URL('../env/browser/modules.mjs', import.meta.url), 'utf8');
  assert.ok(modules.indexOf("import '../../shaders/webgpu/ray-dof-area-gather.js'") >
    modules.indexOf("import '../../shaders/webgpu/ray-dof-disc-gather.js'"));
  assert.match(source, /gather: coherent \? ray\.createRayDofCoherentGatherWGSL : layeredDofKernel === 'area' \? ray\.createRayDofAreaGatherWGSL\s*: layeredDofKernel === 'disc' \? ray\.createRayDofDiscGatherWGSL : ray\.createRayDofBinnedGatherWGSL/);
});
