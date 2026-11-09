import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const before = source.slice(source.indexOf('  const renderOrigin = { x: viewCamPos.x'), source.indexOf('  const cpuBeforeCharacter ='));
const updateStart = source.indexOf('    characterLayer.update(characterDt,');
const update = source.slice(updateStart, source.indexOf('    if (qaTurn)', updateStart));
const shadowStart = source.indexOf('  let characterInRayScene = opticalActive;');
const shadow = source.slice(shadowStart, source.indexOf('  const centers =', shadowStart));
const presentStart = source.indexOf('  let presentTiming;');
const present = source.slice(presentStart, source.indexOf('  // Commit presented motion state', presentStart));
assert.ok(before.length > 100 && update.length > 100 && shadow.length > 100 && present.length > 100);
test('optical game path is explicit localhost-only QA, never a production/default switch', () => {
  const begin = source.indexOf('const opticalGameQA ='), end = source.indexOf(';', begin);
  const expression = source.slice(begin + 'const opticalGameQA ='.length, end);
  for (const [hostname, search, expected] of [['localhost', '', false], ['localhost', '?opticalDof=1', true],
    ['127.0.0.1', '?opticalDof=1', true], ['airengine.tech', '?opticalDof=1', false]])
    assert.equal(vm.runInNewContext(expression, { URLSearchParams, location: { hostname, search } }), expected);
});

test('actual app requests optical geometry before update and snapshots only after presentation-admission gates', () => {
  const events = [], game = { beforeUpdate() { events.push('prepare'); return true; }, snapshotAfterUpdate() { events.push('snapshot'); } };
  const context = { window: { EngineOpticalGame: { create: () => game } }, opticalGameQA: true, opticalGame: null,
    opticalWasActive: false, scope: {}, forceResetAccumulation: false, viewCamPos: { x: 0, y: 1, z: 0 },
    characterLayer: { update() { events.push('update'); } }, rhi: {}, sceneMode: 'lab-room', showCharacterLayer: true,
    renderWidth: 96, renderHeight: 64, enableStereo: false, graphicsCompare: { state: { enabled: false } },
    webgpuFrameGen: false, renderSolverMode: 0, dofMode: 3, aperture: .03, enableReflections: true,
    reflectionBlurMethod: 0, forcePrimaryTransmission: false, forceWorldGeometry: false, forceGlossyPass: false,
    forceIndirectPass: false, cloudLayer: { enabled: false }, waterBodies: [], rocketWorld: null,
    playerCtrl: { buildCharacterUpdateState: v => v }, characterDt: .016, player: { pos: {}, vel: {}, radius: 1 },
    playerUp: {}, playerHasMoveInput: false, playerIsSprinting: false, gravityBody: {}, physicsResult: { playerGrounded: true } };
  vm.runInNewContext(`(() => { ${before} const qaTurn = false; ${update}
    if (opticalActive) opticalGame.snapshotAfterUpdate(); })()`, context);
  assert.deepEqual(events, ['prepare', 'update', 'snapshot']); assert.equal(context.forceResetAccumulation, true);
  const snapshotIndex = source.indexOf('  if (opticalActive) opticalGame.snapshotAfterUpdate();');
  assert.ok(snapshotIndex > source.indexOf('!window.EngineFrameDemand.shouldPresent'));
  assert.ok(snapshotIndex > source.indexOf('opticalActive && !opticalGame.canPresent()'));
  assert.ok(snapshotIndex > source.indexOf('rhi.canStageCharacterFrame?.() === false'));
  assert.ok(snapshotIndex < source.indexOf('  let characterInRayScene = opticalActive;'));
});

test('actual app retains full CPU/GPU BVH with shadows Off, never builds the legacy subset for optics', () => {
  for (const opticalActive of [false, true]) for (const gpu of [false, true]) {
    const events = [], full = {}, context = { opticalActive, showCharacterLayer: true,
      characterLayer: { buildShadowBvh() { events.push('full:cpu'); return full; },
        getShadowGpuInput() { events.push('full:gpu'); return full; },
        getShadowSphere: () => null, getShadowCapsules: () => null,
        buildRayMesh() { assert.fail('Optical primary cannot use the legacy subset'); } },
      rhi: { backend: 'webgpu', characterGpuRefit: gpu }, framePerf: false, enableShadows: false,
      renderSolverMode: 0, lineLightOutIndex: 2,
      window: { EngineReflectionDemand: { needsCharacterShadow: () => false } } };
    const value = vm.runInNewContext(`(() => { ${shadow}
      return {characterInRayScene, characterShadowGpu, characterShadowBvh, characterTris}; })()`, context);
    assert.equal(value.characterInRayScene, opticalActive); assert.equal(value.characterTris, null);
    assert.deepEqual(events, opticalActive ? [gpu ? 'full:gpu' : 'full:cpu'] : []);
    assert.equal(value[gpu ? 'characterShadowGpu' : 'characterShadowBvh'], opticalActive ? full : null);
  }
  assert.match(source, /if \(showCharacterLayer && characterLayer && !opticalActive\) \{\s*const isLab/);
});

test('actual app commits optical planner and private character pose only after successful scene submission', () => {
  for (const fail of [false, true]) {
    const events = [], context = { framePacket: { render: { rigidDraw: null } }, rhi: {},
      window: { EnginePresenter: { presentFrame() { events.push('submit'); if (fail) throw Error('frame failed'); } } },
      characterLayer: { hasPendingOpticalPose: () => true,
        commitPresentedPose: () => events.push('commit:pose'), discardOpticalGeometrySnapshot: () => events.push('discard:pose') },
      opticalGame: { commit: () => events.push('commit:planner'), discard: () => events.push('discard:planner') },
      opticalActive: true, characterDraw: null, skipSceneRender: false, graphicsCompare: {}, enableStereo: false,
      renderWidth: 96, renderHeight: 64, framePerf: null, timeMs: 1, lastPresentTimeMs: 0, gpuBurstSubmitted: false };
    const run = () => vm.runInNewContext(`(() => { ${present} })()`, context);
    if (fail) assert.throws(run, /frame failed/); else run();
    assert.deepEqual(events, fail ? ['submit', 'discard:pose', 'discard:planner'] : ['submit', 'commit:pose', 'commit:planner']);
  }
});

test('packed membership cuts optical transport history on culling, not camera-relative rebasing', () => {
  const lights = source.slice(source.indexOf('  const localPropMaxDist ='), source.indexOf('  let characterInRayScene = opticalActive;'));
  const objects = source.slice(source.indexOf('  const centers = new Float32Array'), source.indexOf('  if (showCharacterLayer && characterLayer && !opticalActive)'));
  const keyStart = source.indexOf('    const physicalTransportKey =');
  const key = source.slice(keyStart, source.indexOf(';', keyStart) + 1);
  const point = x => ({ x, y: 0, z: 0 });
  const box = x => ({ type: 'box', center: point(x), half: point(1),
    axisX: point(1), axisY: { x: 0, y: 1, z: 0 }, axisZ: { x: 0, y: 0, z: 1 },
    color: { r: 1, g: 1, b: 1 }, reflectivity: .1, roughness: .5 });
  const lamp = x => ({ type: 'lineLight', p0: point(x), p1: point(x + 1),
    radius: .05, emission: 3, color: { r: 1, g: 1, b: 1 } });
  const spheres = [0, 1, 20].map(x => ({ pos: point(x), radius: .5,
    color: { r: 1, g: 1, b: 1 }, reflectivity: .1, roughness: .5 }));
  const sceneObjects = [lamp(1), box(1), lamp(20), box(20)];
  function pack(x, { opticalActive = true, debug = false, debugRadius = .3 } = {}) {
    return vm.runInNewContext(`(() => { ${lights} ${objects} ${key}
      return { key: physicalTransportKey, membership: opticalMembership,
        counts: [lineLightOutIndex, outIndex, boxOutIndex], localX: centers[0] }; })()`, {
      opticalActive, sceneMode: 'lab-room', rocketWorld: null, renderOrigin: point(x), sceneObjects, spheres,
      MAX_LINE_LIGHTS: 8, MAX_SPHERES: 32, MAX_BOXES: 32, PLAYER_INDEX: 0, hidePlayerSphere: true,
      sphereMotionValid: false, presentedSphereWorld: null, enableReflections: true,
      showCharacterLayer: debug, playerCtrl: { getHitboxDebugState: () => debug ? { center: point(x), radius: debugRadius } : null },
      window: { EngineSceneLabRoom: { RENDER_DIST: 10 }, EngineRing: { LOCAL_PROP_RENDER_DIST: 10 } },
      enableShadows: true, shadowMethod: 0, enableSmartReflections: false, reflectionBlurMethod: 0,
      enableReflectionShadows: true, ambientMethod: 0, reflectionMaxDist: 100, lightIntensity: 1,
      lightColor: { r: 1, g: 1, b: 1 }, enableSun: false, headlamp: { enabled: false },
    });
  }
  const near = pack(0), rebased = pack(.25), far = pack(20);
  assert.equal(near.key, rebased.key);
  assert.notEqual(near.localX, rebased.localX, 'packed coordinates actually rebased');
  assert.deepEqual([...near.counts], [...far.counts], 'equal counts cannot identify equal membership');
  assert.notEqual(near.key, far.key);
  assert.deepEqual(JSON.parse(JSON.stringify(near.membership)), { lines: [0], spheres: [1], boxes: [1], hitbox: false });
  assert.deepEqual(JSON.parse(JSON.stringify(far.membership)), { lines: [2], spheres: [2], boxes: [3], hitbox: false });
  assert.notEqual(near.key, pack(0, { debug: true }).key);
  assert.notEqual(pack(0, { debug: true }).key, pack(0, { debug: true, debugRadius: .4 }).key);
  assert.notEqual(pack(0, { debug: true }).key, pack(.25, { debug: true }).key,
    'debug geometry moves in world space, not just in render-origin-relative coordinates');
  assert.equal(pack(0, { opticalActive: false }).membership, null);
});
