/**
 * Mocked presenter/RHI call-sequence contract for specialized-first hold.
 * Chrome QA: analytic→hard held mid-view left Rigid unfinished / encoder open.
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
  presentFrame(rhi, packet);
  assert.deepEqual(order, ['begin', 'scene', 'draw', 'character', 'rigid', 'finish', 'end']);
  assert.equal(packet.correspondence.length, 1);
  assert.equal(packet.correspondence[0][0], 'presented');
  assert.equal(packet.render.skipSceneRender, false);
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
  const second = packetFixture();
  assert.doesNotThrow(() => presentFrame(rhi, second));
  assert.equal(encoderOpen, false);
});
