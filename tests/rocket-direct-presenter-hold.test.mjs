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
