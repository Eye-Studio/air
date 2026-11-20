/**
 * Mocked presenter/RHI call-sequence contract for specialized-first hold.
 * Chrome QA: analytic→hard held mid-view left Rigid unfinished / encoder open.
 * Also covers whole-frame sceneSubmitted propagation into app lifecycle.
 * Not GPU, browser, Naga, or visual acceptance.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadPresenter() {
  const window = {};
  vm.runInNewContext(
    readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'),
    { window, performance: { now: () => 0 } },
  );
  return window.EnginePresenter;
}

function packetFixture({ skip = false, stereo = false, rigid = true } = {}) {
  const views = stereo ? [{ viewId: 'L' }, { viewId: 'R' }] : [{}];
  const correspondence = [];
  return {
    render: {
      baseFrame: { shadowMethod: 0 },
      scene: { id: 'scene' },
      views,
      skipSceneRender: skip,
      rigidDraw: rigid
        ? {
          createForView: () => [{ id: 'mesh', frame: {} }],
        }
        : null,
      characterDraw: {
        state: { rasterVisible: true },
        lighting: { rawDirectSun: 1 },
        shadow: null,
        createForView: (_view, _frame) => ({
          state: { rasterVisible: true },
          viewport: { x: 0, y: 0, width: 8, height: 8 },
          lighting: { rawDirectSun: 1 },
          shadow: null,
        }),
        notePresentedView(state) { correspondence.push(['presented', state]); },
        noteCulledView(state) { correspondence.push(['culled', state]); },
      },
    },
    correspondence,
  };
}

test('hold flipped in beginFrame: begin+end only; no scene/view/rigid/correspondence', () => {
  const presentFrame = loadPresenter().presentFrame;
  const order = [];
  let unfinished = false;
  const packet = packetFixture();
  const rhi = {
    beginFrame(frame) {
      order.push('begin');
      assert.equal(frame.skipSceneRender, false);
      // Simulate specialized-first analytic→hard hold at the frame boundary.
      frame.skipSceneRender = true;
      frame.primaryViewCount = 0;
      unfinished = true;
    },
    setScene() { order.push('scene'); throw Error('must not upload scene on hold'); },
    drawView() { order.push('draw'); throw Error('must not drawView on hold'); },
    drawCharacter() { order.push('character'); throw Error('must not draw character on hold'); },
    drawRigidSurfaces() { order.push('rigid'); throw Error('Rigid requires unfinished current view'); },
    finishView() { order.push('finish'); throw Error('must not finishView on hold'); },
    endFrame() {
      order.push('end');
      unfinished = false;
    },
    abortFrame() { order.push('abort'); unfinished = false; },
  };
  presentFrame(rhi, packet);
  assert.deepEqual(order, ['begin', 'end']);
  assert.equal(unfinished, false);
  assert.equal(packet.render.skipSceneRender, true);
  assert.equal(packet.render.baseFrame.primaryViewCount, 0);
  assert.equal(packet.correspondence.length, 0);
  assert.equal(packet.render.sceneSubmitted, false);
  assert.equal(packet.render.presentSubmission.sceneSubmitted, false);
  assert.equal(packet.render.presentSubmission.heldLastFrame, true);
  assert.equal(packet.render.presentSubmission.requestedSkipSceneRender, false);
});

test('requested framegen skip still begin+end only without publishing draw path', () => {
  const presentFrame = loadPresenter().presentFrame;
  const order = [];
  const packet = packetFixture({ skip: true });
  const rhi = {
    beginFrame(frame) {
      order.push('begin');
      assert.equal(frame.skipSceneRender, true);
      // Must not mutate a requested skip into a draw.
      assert.equal(frame.primaryViewCount, 0);
    },
    setScene() { order.push('scene'); },
    drawView() { order.push('draw'); },
    drawRigidSurfaces() { order.push('rigid'); },
    endFrame() { order.push('end'); },
  };
  presentFrame(rhi, packet);
  assert.deepEqual(order, ['begin', 'end']);
  assert.equal(packet.render.sceneSubmitted, false);
  assert.equal(packet.render.presentSubmission.heldLastFrame, false);
  assert.equal(packet.render.presentSubmission.requestedSkipSceneRender, true);
});

test('normal mono path unchanged when beginFrame does not hold', () => {
  const presentFrame = loadPresenter().presentFrame;
  const order = [];
  const packet = packetFixture();
  const rhi = {
    beginFrame(frame) {
      order.push('begin');
      assert.equal(!!frame.skipSceneRender, false);
      assert.equal(frame.primaryViewCount, 1);
    },
    setScene() { order.push('scene'); },
    drawView() { order.push('draw'); },
    drawCharacter() { order.push('character'); },
    drawRigidSurfaces() { order.push('rigid'); },
    finishView() { order.push('finish'); },
    endFrame() { order.push('end'); },
  };
  const measured = presentFrame(rhi, packet, { measureCpu: true });
  assert.deepEqual(order, ['begin', 'scene', 'draw', 'character', 'rigid', 'finish', 'end']);
  assert.equal(packet.correspondence.length, 1);
  assert.equal(packet.correspondence[0][0], 'presented');
  assert.equal(packet.render.skipSceneRender, false);
  assert.equal(packet.render.sceneSubmitted, true);
  assert.equal(packet.render.presentSubmission.heldLastFrame, false);
  assert.equal(measured.sceneSubmitted, true);
  assert.equal(measured.heldLastFrame, false);
});

test('stereo and compare still draw all views when not held', () => {
  const presentFrame = loadPresenter().presentFrame;
  const stereoOrder = [];
  const stereo = packetFixture({ stereo: true, rigid: false });
  presentFrame({
    beginFrame() { stereoOrder.push('begin'); },
    setScene() { stereoOrder.push('scene'); },
    drawView(v) { stereoOrder.push(`draw:${v.viewId}`); },
    drawCharacter() { stereoOrder.push('character'); },
    finishView() { stereoOrder.push('finish'); },
    endFrame() { stereoOrder.push('end'); },
  }, stereo, { enableStereo: true });
  assert.deepEqual(stereoOrder, [
    'begin', 'scene', 'draw:L', 'character', 'finish', 'draw:R', 'character', 'finish', 'end',
  ]);
  assert.equal(stereo.render.sceneSubmitted, true);

  const compareOrder = [];
  const compare = packetFixture({ rigid: false });
  presentFrame({
    beginFrame() { compareOrder.push('begin'); },
    setScene() { compareOrder.push('scene'); },
    drawView(v) { compareOrder.push(`draw:${v.viewId}`); },
    drawCharacter() { compareOrder.push('character'); },
    finishView() { compareOrder.push('finish'); },
    endFrame() { compareOrder.push('end'); },
  }, compare, {
    graphicsCompare: {
      state: { enabled: true },
      makeViews: () => [
        { view: {}, frameSide: 'left' },
        { view: {}, frameSide: 'right' },
      ],
      apply: (frame) => frame,
    },
  });
  assert.equal(compareOrder.filter((s) => s.startsWith('draw:')).length, 2);
  assert.deepEqual(compareOrder.slice(0, 2), ['begin', 'scene']);
  assert.equal(compareOrder.at(-1), 'end');
  assert.equal(compare.render.sceneSubmitted, true);
});

test('hold leaves no unfinished encoder: next beginFrame allowed', () => {
  const presentFrame = loadPresenter().presentFrame;
  let encoderOpen = false;
  const rhi = {
    beginFrame(frame) {
      if (encoderOpen) throw new Error('RHI disposed or previous frame unfinished');
      encoderOpen = true;
      frame.skipSceneRender = true;
      frame.primaryViewCount = 0;
    },
    setScene() { throw Error('no scene'); },
    drawView() { throw Error('no draw'); },
    drawRigidSurfaces() { throw Error('Rigid requires unfinished current view'); },
    endFrame() { encoderOpen = false; },
    abortFrame() { encoderOpen = false; },
  };
  const first = packetFixture();
  presentFrame(rhi, first);
  assert.equal(encoderOpen, false);
  assert.equal(first.render.sceneSubmitted, false);
  const second = packetFixture();
  assert.doesNotThrow(() => presentFrame(rhi, second));
  assert.equal(encoderOpen, false);
  assert.equal(second.render.sceneSubmitted, false);
});

test('throw before endFrame leaves sceneSubmitted false', () => {
  const presentFrame = loadPresenter().presentFrame;
  const packet = packetFixture();
  packet.render.sceneSubmitted = true; // stale prior frame must not stick
  assert.throws(() => presentFrame({
    beginFrame() {},
    setScene() { throw Error('upload failed'); },
    endFrame() { throw Error('must not end'); },
    abortFrame() {},
  }, packet), /upload failed/);
  assert.equal(packet.render.sceneSubmitted, false);
});

test('keep-playing: analytic→hard keeps drawing with pinned effective method 3', () => {
  const presentFrame = loadPresenter().presentFrame;
  const order = [];
  const uploads = [];
  const packet = packetFixture({ stereo: true, rigid: false });
  packet.render.baseFrame.shadowMethod = 0; // UI requested hard
  const rhi = {
    beginFrame(frame) {
      order.push('begin');
      assert.equal(frame.shadowMethod, 0);
      frame.requestedShadowMethod = frame.shadowMethod;
      // Production keep-playing: continue with specialized analytic (effective 3).
      frame.shadowMethod = 3;
      frame.keepPlayingDirectMethod3 = true;
      assert.equal(frame.skipSceneRender, false);
    },
    setScene() { order.push('scene'); },
    drawView(view) {
      order.push(`draw:${view.viewId}`);
      // Stereo must upload the same effective method as beginFrame pinned.
      uploads.push(packet.render.baseFrame.shadowMethod);
      assert.equal(packet.render.baseFrame.shadowMethod, 3);
      assert.equal(packet.render.baseFrame.requestedShadowMethod, 0);
    },
    drawCharacter() { order.push('character'); },
    finishView() { order.push('finish'); },
    endFrame() { order.push('end'); },
  };
  presentFrame(rhi, packet, { enableStereo: true });
  assert.deepEqual(order, [
    'begin', 'scene', 'draw:L', 'character', 'finish', 'draw:R', 'character', 'finish', 'end',
  ]);
  assert.deepEqual(uploads, [3, 3]);
  assert.equal(packet.render.sceneSubmitted, true);
  assert.equal(packet.render.presentSubmission.heldLastFrame, false);
});

test('keep-playing unavailable: no prior pipeline still holds begin+end only', () => {
  const presentFrame = loadPresenter().presentFrame;
  const order = [];
  const packet = packetFixture();
  packet.render.baseFrame.shadowMethod = 0;
  presentFrame({
    beginFrame(frame) {
      order.push('begin');
      // Failure / no compatible specialized bank: retain hold.
      frame.skipSceneRender = true;
      frame.primaryViewCount = 0;
    },
    setScene() { order.push('scene'); throw Error('must not upload'); },
    drawView() { order.push('draw'); throw Error('must not draw'); },
    endFrame() { order.push('end'); },
  }, packet);
  assert.deepEqual(order, ['begin', 'end']);
  assert.equal(packet.render.sceneSubmitted, false);
  assert.equal(packet.render.presentSubmission.heldLastFrame, true);
});

test('compare keep-playing pins one effective method for both sides', () => {
  const presentFrame = loadPresenter().presentFrame;
  const methods = [];
  const packet = packetFixture({ rigid: false });
  packet.render.baseFrame.shadowMethod = 0;
  presentFrame({
    beginFrame(frame) {
      frame.requestedShadowMethod = frame.shadowMethod;
      frame.shadowMethod = 3; // keep-playing pin before compare.apply
    },
    setScene() {},
    drawView() {
      // After compare.apply may try to set hard on one side, production drawView
      // re-pins via getDirectLocalMethod3EffectiveUploadMethod. Simulate that pin.
      packet.render.baseFrame.shadowMethod = 3;
      methods.push(packet.render.baseFrame.shadowMethod);
    },
    drawCharacter() {},
    finishView() {},
    endFrame() {},
  }, packet, {
    graphicsCompare: {
      state: { enabled: true },
      makeViews: () => [
        { view: { viewId: 'L' }, frameSide: 'left' },
        { view: { viewId: 'R' }, frameSide: 'right' },
      ],
      apply: (frame, side) => ({
        ...frame,
        shadowMethod: side === 'right' ? 0 : 3,
      }),
    },
  });
  assert.deepEqual(methods, [3, 3]);
  assert.equal(packet.render.sceneSubmitted, true);
});

test('sequence: pending Direct preview still presents scene; framegen skip stays begin+end', () => {
  const presentFrame = loadPresenter().presentFrame;
  // Progressive preview with Method3 pending must keep a real scene path.
  const previewOrder = [];
  const preview = packetFixture();
  preview.render.baseFrame.shadowMethod = 3;
  presentFrame({
    beginFrame(frame) {
      previewOrder.push('begin');
      assert.equal(frame.skipSceneRender, false);
      assert.equal(frame.shadowMethod, 3);
      // Pending Direct: production leaves preview drawing (no hold flip).
      assert.equal(frame.primaryViewCount, 1);
    },
    setScene() { previewOrder.push('scene'); },
    drawView() { previewOrder.push('draw'); },
    drawCharacter() { previewOrder.push('character'); },
    drawRigidSurfaces() { previewOrder.push('rigid'); },
    finishView() { previewOrder.push('finish'); },
    endFrame() { previewOrder.push('end'); },
  }, preview);
  assert.deepEqual(previewOrder, ['begin', 'scene', 'draw', 'character', 'rigid', 'finish', 'end']);
  assert.equal(preview.render.sceneSubmitted, true);
  assert.equal(preview.render.presentSubmission.heldLastFrame, false);

  // Existing framegen skip remains begin+end only and never invents a draw.
  const skipOrder = [];
  const skipped = packetFixture({ skip: true });
  presentFrame({
    beginFrame(frame) {
      skipOrder.push('begin');
      assert.equal(frame.skipSceneRender, true);
      assert.equal(frame.primaryViewCount, 0);
    },
    setScene() { skipOrder.push('scene'); },
    drawView() { skipOrder.push('draw'); },
    endFrame() { skipOrder.push('end'); },
  }, skipped);
  assert.deepEqual(skipOrder, ['begin', 'end']);
  assert.equal(skipped.render.presentSubmission.requestedSkipSceneRender, true);
  assert.equal(skipped.render.presentSubmission.heldLastFrame, false);
});

test('sequence: first canonical keep-playing pin stays coherent across stereo', () => {
  const presentFrame = loadPresenter().presentFrame;
  const methods = [];
  const packet = packetFixture({ stereo: true, rigid: false });
  packet.render.baseFrame.shadowMethod = 0;
  presentFrame({
    beginFrame(frame) {
      frame.requestedShadowMethod = frame.shadowMethod;
      // First coherent canonical/keep-playing publication pins method 3.
      frame.shadowMethod = 3;
      frame.keepPlayingDirectMethod3 = true;
      assert.equal(frame.skipSceneRender, false);
    },
    setScene() {},
    drawView() {
      methods.push(packet.render.baseFrame.shadowMethod);
      assert.equal(packet.render.baseFrame.requestedShadowMethod, 0);
      assert.equal(packet.render.baseFrame.shadowMethod, 3);
    },
    drawCharacter() {},
    finishView() {},
    endFrame() {},
  }, packet, { enableStereo: true });
  assert.deepEqual(methods, [3, 3]);
  assert.equal(packet.render.sceneSubmitted, true);
  assert.equal(packet.render.presentSubmission.heldLastFrame, false);
});

test('qaRocketFrameReceipt: held null; generated identity; off zero arm/take; no-scene kinds', () => {
  const presentFrame = loadPresenter().presentFrame;
  const boundary = Object.freeze({
    scope: 'same-frame RHI beginFrame boundary; command submission is not GPU completion',
    relief: Object.freeze({
      publication: 7,
      current: 'single-point-v3',
      requested: null,
      state: 'ready',
      waitingFor: null,
      consumed: true,
    }),
    method3: Object.freeze({
      source: 'method3',
      pending: null,
      transition: 'ready',
      readiness: 'ready',
      requestedMethod: 3,
      effectiveMethod: 3,
      drawAllowed: true,
      keepPlaying: false,
      holdLastFrame: false,
    }),
    transmission: Object.freeze({ state: 'ready', ready: true }),
    transmissionObservation: Object.freeze({ state: 'ready' }),
    reflections: Object.freeze({ base: 'ready', glossy: 'idle', indirect: 'idle' }),
    core: Object.freeze({ state: 'ready', ready: true }),
  });
  let takes = 0;
  let arms = 0;
  function rhiWithBoundary(hold) {
    return {
      armQaRocketFrameReceipt() { arms += 1; },
      beginFrame(frame) {
        if (!hold) return;
        frame.skipSceneRender = true;
        frame.primaryViewCount = 0;
      },
      setScene() { if (hold) throw Error('must not upload scene on hold'); },
      drawView() { if (hold) throw Error('must not drawView on hold'); },
      drawCharacter() {},
      drawRigidSurfaces() {},
      finishView() {},
      endFrame() {},
      takeQaRocketFrameBoundaryReceipt() {
        takes += 1;
        return hold ? Object.freeze({ ...boundary, skipSceneRender: true }) : boundary;
      },
    };
  }

  const held = packetFixture();
  held.render.baseFrame.shadowMethod = 3;
  held.render.baseFrame.viewReliefSchema = 3;
  presentFrame(rhiWithBoundary(true), held, { qaRocketFrameReceipt: true });
  assert.equal(held.render.presentSubmission.heldLastFrame, true);
  assert.equal(held.render.sceneSubmitted, false);
  assert.equal(held.render.qaRocketFrameReceipt, null);
  assert.equal(arms, 1);
  assert.equal(takes, 1);

  takes = 0;
  arms = 0;
  const generated = packetFixture();
  generated.render.baseFrame.shadowMethod = 3;
  generated.render.baseFrame.requestedShadowMethod = 3;
  generated.render.baseFrame.viewReliefSchema = 3;
  presentFrame(rhiWithBoundary(false), generated, { qaRocketFrameReceipt: true });
  const receipt = generated.render.qaRocketFrameReceipt;
  assert.equal(generated.render.presentSubmission.heldLastFrame, false);
  assert.equal(generated.render.sceneSubmitted, true);
  assert.equal(receipt.presentationKind, 'generated');
  assert.equal(receipt.commandSubmitted, true);
  assert.equal(receipt.gpuComplete, false);
  assert.equal(receipt.relief.publication, 7);
  assert.equal(receipt.relief.current, 'single-point-v3');
  assert.equal(receipt.relief.consumed, true);
  assert.equal(receipt.method3.source, 'method3');
  assert.equal(receipt.method3.effectiveMethod, 3);
  assert.equal(receipt.method3.readiness, 'ready');
  assert.equal(receipt.transmission.ready, true);
  assert.equal(receipt.reflections.base, 'ready');
  assert.equal(receipt.core.ready, true);
  assert.equal(receipt.viewReliefSchema, 3);
  assert.equal(arms, 1);
  assert.equal(takes, 1);

  takes = 0;
  arms = 0;
  const off = packetFixture();
  presentFrame(rhiWithBoundary(false), off);
  assert.equal(off.render.qaRocketFrameReceipt, null);
  assert.equal(arms, 0);
  assert.equal(takes, 0);

  const noScene = packetFixture();
  noScene.render.scene = null;
  presentFrame({
    armQaRocketFrameReceipt() { arms += 1; },
    beginFrame() {},
    endFrame() {},
    takeQaRocketFrameBoundaryReceipt() { takes += 1; return boundary; },
  }, noScene, { qaRocketFrameReceipt: true });
  assert.equal(noScene.render.qaRocketFrameReceipt.presentationKind, 'no-scene');
  assert.equal(noScene.render.qaRocketFrameReceipt.commandSubmitted, false);
  assert.equal(noScene.render.qaRocketFrameReceipt.gpuComplete, false);
  assert.equal(arms, 1);
});

test('reused packet: success then throw clears stale qaRocketFrameReceipt', () => {
  const presentFrame = loadPresenter().presentFrame;
  const packet = packetFixture();
  packet.render.baseFrame.shadowMethod = 3;
  packet.render.baseFrame.requestedShadowMethod = 3;
  presentFrame({
    armQaRocketFrameReceipt() {},
    beginFrame() {},
    setScene() {},
    drawView() {},
    drawCharacter() {},
    drawRigidSurfaces() {},
    finishView() {},
    endFrame() {},
    takeQaRocketFrameBoundaryReceipt() {
      return Object.freeze({
        relief: Object.freeze({ publication: 3, current: 'single-point-v3', consumed: true }),
        method3: Object.freeze({ source: 'method3', effectiveMethod: 3, readiness: 'ready' }),
        transmission: null,
        transmissionObservation: null,
        reflections: null,
        core: Object.freeze({ state: 'ready', ready: true }),
      });
    },
  }, packet, { qaRocketFrameReceipt: true });
  assert.equal(packet.render.qaRocketFrameReceipt.presentationKind, 'generated');
  assert.equal(packet.render.sceneSubmitted, true);

  assert.throws(() => presentFrame({
    armQaRocketFrameReceipt() {},
    beginFrame() {},
    setScene() { throw Error('upload failed'); },
    endFrame() { throw Error('must not end'); },
    abortFrame() {},
  }, packet, { qaRocketFrameReceipt: true }), /upload failed/);
  assert.equal(packet.render.qaRocketFrameReceipt, null);
  assert.equal(packet.render.sceneSubmitted, false);

  // Diagnostics-off reuse after a prior success must also leave no stale receipt.
  presentFrame({
    armQaRocketFrameReceipt() { throw Error('must not arm when off'); },
    beginFrame() {},
    setScene() {},
    drawView() {},
    drawCharacter() {},
    drawRigidSurfaces() {},
    finishView() {},
    endFrame() {},
    takeQaRocketFrameBoundaryReceipt() { throw Error('must not take when off'); },
  }, packet);
  assert.equal(packet.render.qaRocketFrameReceipt, null);

  presentFrame({
    armQaRocketFrameReceipt() {},
    beginFrame() {},
    setScene() {},
    drawView() {},
    drawCharacter() {},
    drawRigidSurfaces() {},
    finishView() {},
    endFrame() {},
    takeQaRocketFrameBoundaryReceipt() {
      return Object.freeze({ relief: Object.freeze({ publication: 4 }), method3: null });
    },
  }, packet, { qaRocketFrameReceipt: true });
  assert.equal(packet.render.qaRocketFrameReceipt.presentationKind, 'generated');
  assert.throws(() => presentFrame({
    beginFrame() {},
    setScene() { throw Error('upload failed again'); },
    endFrame() { throw Error('must not end'); },
    abortFrame() {},
  }, packet), /upload failed again/);
  assert.equal(packet.render.qaRocketFrameReceipt, null);
});

test('RHI production gate: spies off = zero diagnostics reads; frozen generation survives mutation', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const start = source.indexOf('function captureQaRocketFrameBoundaryIfEnabled');
  const end = source.indexOf('\n  const { limitBitmapForTexture', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.runInNewContext(`${source.slice(start, end)}\nthis.capture = captureQaRocketFrameBoundaryIfEnabled;`, context);
  const capture = context.capture;

  let reliefReads = 0;
  let transmissionReads = 0;
  let coreReads = 0;
  let readyReads = 0;
  let observationReads = 0;
  let reflectionReads = 0;
  let publication = 11;
  const readers = {
    getReliefSourceStatus() {
      reliefReads += 1;
      return {
        publication,
        current: 'single-point-v3',
        requested: null,
        state: 'ready',
        waitingFor: null,
      };
    },
    getTransmissionStatus() { transmissionReads += 1; return { state: 'ready', ready: true }; },
    getCoreStatus() { coreReads += 1; return { state: 'ready' }; },
    isCoreReady() { readyReads += 1; return true; },
    getTransmissionObservation() { observationReads += 1; return { state: 'idle' }; },
    getReflectionCompilationStatus() { reflectionReads += 1; return { base: 'ready' }; },
    reliefConsumed: true,
    method3Status: {
      published: 'method3',
      pending: null,
      transition: 'ready',
      requestedMethod: 3,
      effectiveMethod: 3,
      drawAllowed: true,
      keepPlaying: false,
      holdLastFrame: false,
    },
    frame: { requestedShadowMethod: 3, shadowMethod: 3, skipSceneRender: false },
  };

  assert.equal(capture(false, readers), null);
  assert.equal(capture(undefined, readers), null);
  assert.equal(reliefReads + transmissionReads + coreReads + readyReads + observationReads + reflectionReads, 0);

  const frozen = capture(true, readers);
  assert.equal(reliefReads, 1);
  assert.equal(transmissionReads, 1);
  assert.equal(coreReads, 1);
  assert.equal(readyReads, 1);
  assert.equal(observationReads, 1);
  assert.equal(reflectionReads, 1);
  assert.equal(frozen.relief.publication, 11);
  assert.equal(frozen.gpuComplete, undefined);
  assert.equal(frozen.scope.includes('not GPU completion'), true);
  publication = 99;
  assert.equal(frozen.relief.publication, 11);
  assert.equal(frozen.relief.consumed, true);
  assert.equal(frozen.method3.effectiveMethod, 3);
  assert.equal(frozen.core.ready, true);

  assert.match(source, /const qaRocketFrameReceipt = qaRocketFrameReceiptArmed === true;/);
  assert.match(source, /if \(qaRocketFrameReceipt\) \{/);
  assert.match(source, /armQaRocketFrameReceipt\(\) \{ qaRocketFrameReceiptArmed = true; \}/);
  const begin = source.indexOf('beginFrame(nextFrame)');
  const armConsume = source.indexOf('const qaRocketFrameReceipt = qaRocketFrameReceiptArmed === true;', begin);
  const statusCall = source.indexOf('captureQaRocketFrameBoundaryIfEnabled(true', begin);
  assert.ok(armConsume > begin && statusCall > armConsume);
});

test('app loopback-only qaRocketFrameReceipt default off and presentFrame wiring', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('function shouldUseQaRocketFrameReceipt(');
  const end = app.indexOf('\nfunction createSceneScope()');
  assert.ok(start >= 0 && end > start);
  const context = { URLSearchParams };
  vm.runInNewContext(`${app.slice(start, end)}\nthis.shouldUseQaRocketFrameReceipt = shouldUseQaRocketFrameReceipt;`, context);
  const choose = context.shouldUseQaRocketFrameReceipt;
  assert.equal(choose({ hostname: 'localhost', search: '?qaRocketFrameReceipt=1' }), true);
  assert.equal(choose({ hostname: '127.0.0.1', search: '?qaRocketFrameReceipt=1' }), true);
  assert.equal(choose({ hostname: '[::1]', search: '?qaRocketFrameReceipt=1' }), true);
  assert.equal(choose({ hostname: 'example.com', search: '?qaRocketFrameReceipt=1' }), false);
  assert.equal(choose({ hostname: 'localhost', search: '' }), false);
  assert.equal(choose({ hostname: 'localhost', search: '?qaRocketFrameReceipt=0' }), false);
  assert.equal(choose({ hostname: 'localhost', search: '?qaRocketFrameReceipt=1&qaRocketFrameReceipt=1' }), false);
  assert.match(app, /qaRocketFrameReceipt,/);
  assert.match(app, /const qaRocketFrameReceipt = shouldUseQaRocketFrameReceipt\(\{/);
});

test('qaRocketFrameReceiptCaptureField: omit off; one latest; null after held/fail/clear', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('function qaRocketFrameReceiptCaptureField(');
  const end = app.indexOf('\nfunction createSceneScope()');
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.runInNewContext(
    `${app.slice(start, end)}\nthis.qaRocketFrameReceiptCaptureField = qaRocketFrameReceiptCaptureField;`,
    context,
  );
  const field = context.qaRocketFrameReceiptCaptureField;
  const generated = Object.freeze({ presentationKind: 'generated', commandSubmitted: true });
  assert.equal(field(false, generated), undefined);
  assert.equal(field(undefined, generated), undefined);
  assert.equal(field(true, generated), generated);
  assert.equal(field(true, null), null);
  assert.equal(field(true, undefined), null);
  // Lifecycle: generated → held null → fail null → scene-clear null; off stays omitted.
  let latest = null;
  latest = generated;
  assert.equal(field(true, latest), generated);
  latest = null; // held
  assert.equal(field(true, latest), null);
  latest = generated;
  latest = null; // present throw
  assert.equal(field(true, latest), null);
  latest = generated;
  latest = null; // scene close
  assert.equal(field(true, latest), null);
  assert.equal(field(false, latest), undefined);
});

test('captureSceneDiagnostics wires one latest qaRocketFrameReceipt only when opt-in', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /let latestQaRocketFrameReceipt = null;/);
  assert.match(app, /if \(qaRocketFrameReceipt === true\) \{\s*latestQaRocketFrameReceipt = framePacket\.render\.qaRocketFrameReceipt \?\? null;/);
  assert.match(app, /if \(qaRocketFrameReceipt === true\) latestQaRocketFrameReceipt = null;/);
  assert.match(app, /typeof qaRocketFrameReceipt !== 'undefined' && qaRocketFrameReceipt === true/);
  assert.match(app, /report\.qaRocketFrameReceipt = \(typeof latestQaRocketFrameReceipt === 'undefined'/);

  const start = app.indexOf('function captureSceneDiagnostics() {');
  const end = app.indexOf('\nconst diagnosticsButton', start);
  assert.ok(start >= 0 && end > start);
  const generated = Object.freeze({
    scope: 'opt-in QA same-frame Rocket receipt; present endFrame is command submit, not GPU completion',
    presentationKind: 'generated',
    commandSubmitted: true,
    gpuComplete: false,
  });
  function runCapture({ enabled, latest }) {
    const doc = {
      baseURI: 'http://localhost/?qaRocketFrameReceipt=1',
      visibilityState: 'visible',
      hasFocus: () => true,
      scripts: [],
    };
    const value = {
      qaRocketFrameReceipt: enabled,
      latestQaRocketFrameReceipt: latest,
      rhi: null,
      rhiCreationPromise: null,
      rocketMission: true,
      ACTIVE_SCENE: 'earth',
      document: doc,
      URL,
      exposureDecisionSource: 'uninitialized',
      exposureDecisionLuma: null,
      exposureDecisionMeter: null,
      exposureDecisionTarget: null,
      exposureDecisionFrameTime: null,
      currentExposure: 1,
      exposureSceneLuma: 0.18,
      virtualFStop: 5.6,
      virtualISO: 100,
      autoISO: true,
      gpuExposureEnabled: true,
      window: {
        EngineSettingsRegistry: { readInitialState() { return {}; } },
        EngineFramePerf: { snapshotActive() { return null; } },
      },
    };
    vm.createContext(value);
    vm.runInContext(app.slice(start, end), value);
    return value.captureSceneDiagnostics();
  }

  const off = runCapture({ enabled: false, latest: generated });
  assert.equal(Object.hasOwn(off, 'qaRocketFrameReceipt'), false);

  const beforePresent = runCapture({ enabled: true, latest: null });
  assert.equal(beforePresent.qaRocketFrameReceipt, null);

  const live = runCapture({ enabled: true, latest: generated });
  assert.equal(live.qaRocketFrameReceipt, generated);

  const held = runCapture({ enabled: true, latest: null });
  assert.equal(held.qaRocketFrameReceipt, null);
});

test('app integration vm: hold vs real submission gates commits', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /let skipSceneRender = frameGenActive && !shouldRenderRayFrame/);
  assert.match(app, /skipSceneRender = framePacket\.render\.sceneSubmitted !== true/);
  assert.match(app, /gpuBurstSubmitted = !skipSceneRender/);
  assert.match(app, /if \(skipSceneRender\) framePacket\.render\.rigidDraw\?\.discard\(\)/);
  assert.match(app, /else framePacket\.render\.rigidDraw\?\.commit\(\)/);

  const begin = app.indexOf('  let presentTiming;');
  const finish = app.indexOf('  if (framePerf) {', begin);
  assert.ok(begin > 0 && finish > begin);
  const block = app.slice(begin, finish);

  function run(sceneSubmitted) {
    const events = [];
    const motion = { commits: 0, commit() { this.commits++; events.push('motion'); } };
    const views = [{
      camPos: { x: 0, y: 0, z: 0 }, camForward: { x: 0, y: 0, z: -1 },
      camRight: { x: 1, y: 0, z: 0 }, camUp: { x: 0, y: 1, z: 0 },
      renderOrigin: { x: 0, y: 0, z: 0 },
    }];
    const context = {
      framePacket: {
        render: {
          views,
          rigidDraw: {
            discard: () => events.push('discard'),
            commit: () => events.push('commit'),
          },
        },
      },
      presentedViews: views,
      window: {
        EnginePresenter: {
          presentFrame(_rhi, packet) {
            packet.render.sceneSubmitted = sceneSubmitted;
            packet.render.skipSceneRender = !sceneSubmitted;
            packet.render.presentSubmission = {
              sceneSubmitted,
              skipSceneRender: !sceneSubmitted,
              heldLastFrame: !sceneSubmitted,
              requestedSkipSceneRender: false,
            };
            return null;
          },
        },
      },
      rhi: {}, graphicsCompare: null, enableStereo: false, renderWidth: 1, renderHeight: 1,
      framePerf: null, timeMs: 2000, lastPresentTimeMs: 1000, gpuBurstSubmitted: false,
      skipSceneRender: false, pathTracingActive: true, pathSampleCount: 4,
      lastRayFramePresentMs: 1000, smoothedRayFps: 30,
      characterDraw: { state: {} },
      characterLayer: { commitPresentedPose: () => events.push('pose') },
      spheres: [{ pos: { x: 1, y: 2, z: 3 } }],
      presentedSphereWorld: null, Float64Array,
      sphereMotionValid: false, postPrevCamera: null,
      effectiveFov: 70, viewCamPos: { x: 0, y: 0, z: 0 },
      renderBasis: {
        forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 },
      },
      motionHistory: motion, renderOrigin: { x: 0, y: 0, z: 0 },
      qaRocketFrameReceipt: false,
    };
    vm.runInNewContext(`(function () {\n${block}\n})()`, context);
    return { events, context, motion };
  }

  const held = run(false);
  assert.deepEqual(held.events, ['discard']);
  assert.equal(held.context.gpuBurstSubmitted, false);
  assert.equal(held.context.skipSceneRender, true);
  assert.equal(held.context.pathSampleCount, 4);
  assert.equal(held.context.lastRayFramePresentMs, 1000);
  assert.equal(held.motion.commits, 0);
  assert.equal(held.context.sphereMotionValid, false);

  const real = run(true);
  assert.deepEqual(real.events, ['commit', 'pose', 'motion']);
  assert.equal(real.context.gpuBurstSubmitted, true);
  assert.equal(real.context.skipSceneRender, false);
  assert.equal(real.context.pathSampleCount, 5);
  assert.equal(real.context.lastRayFramePresentMs, 2000);
  assert.equal(real.motion.commits, 1);
  assert.equal(real.context.sphereMotionValid, true);
});
