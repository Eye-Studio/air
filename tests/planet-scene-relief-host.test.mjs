import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {createInitialReliefPublication} from '../engine/terrain/initial-relief-publication.mjs';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const boot = source.slice(source.indexOf('async function boot()'));
const start = boot.indexOf('    if (planetReliefPolicy.global) {');
const end = boot.indexOf('    if (window.EngineCharacterReady) {', start);
assert.ok(start >= 0 && end > start);
const initialization = boot.slice(start, end);
const actorStart = source.indexOf('function ensurePlanetReliefStreams() {');
const actorEnd = source.indexOf('let terrainRetryInProgress = false;', actorStart);
assert.ok(actorStart >= 0 && actorEnd > actorStart);
const actorInitialization = source.slice(actorStart, actorEnd);
const prepareSignature = 'function preparePlanetReliefGpu(packet, options = {}) {';
const prepareStart = source.indexOf(prepareSignature);
assert.ok(prepareStart >= 0);
let prepareDepth = 1, prepareEnd = prepareStart + prepareSignature.length;
while (prepareDepth && prepareEnd < source.length) {
  if (source[prepareEnd] === '{') prepareDepth++;
  if (source[prepareEnd] === '}') prepareDepth--;
  prepareEnd++;
}
assert.equal(prepareDepth, 0);
const joinedPreparation = source.slice(prepareStart, prepareEnd);

test('Rocket keeps the mission primary immutable while Earth retains transactional actor migration', () => {
  for (const rocketMission of [false, true]) {
    const calls = [];
    const scope = vm.createContext({
      rocketMission, sceneClosed: false, ACTIVE_SCENE: 'earth', sceneMode: 'earth',
      globalReliefPayload: { overview: {}, relief: {} },
      planetReliefPolicy: { fine: true, point: true }, gravityBody: { center: {}, radius: 6371000 },
      terrainPatch: {}, terrainStream: {}, planetReliefStream: null, planetCameraRelief: null,
      window: { fetch() {}, crypto: {}, EngineGlobalRelief: {
        createStream(options) { calls.push(['actor', options]); return 'actor'; },
        createCameraStream(options) { calls.push(['camera', options]); return 'camera'; },
      } },
    });
    vm.runInContext(actorInitialization + '\nensurePlanetReliefStreams(); ensurePlanetReliefStreams();', scope);
    assert.equal(scope.planetReliefStream, rocketMission ? null : 'actor');
    assert.equal(scope.planetCameraRelief, 'camera');
    assert.equal(calls[0][1].pointDetail, true);
    assert.equal(calls[0][1].protectPrimary, true, 'ground scenes keep exact primary protection');
    assert.equal(calls.length, rocketMission ? 1 : 2, 'owners are not recreated');
  }
});

async function host({ sceneMode = 'orbit', existing = null, closed = false, rejected = false, mesh = null } = {}) {
  const payload = { packet: new Float32Array([1]), source: 'verified fixture', overview: {}, relief: {} };
  const calls = [], elements = [];
  const camera = {};
  const scope = vm.createContext({
    planetReliefPolicy: { global: true, fine: true, point: true },
    sceneMode, ACTIVE_SCENE: sceneMode, rocketMission: false, terrainStream: null,
    planetReliefStream: null, globalReliefPayload: sceneMode === 'earth' ? payload : null,
    planetCameraRelief: existing, planetMeshScene: mesh, initialReliefPublication: null, sceneClosed: closed, forceResetAccumulation: false,
    sceneLifetime: new AbortController(), gravityBody: { radius: 6371000 },
    document: { createElement() { return { style: {} }; }, body: { append(value) { elements.push(value); } } },
    rhi: { prepareGlobalRelief(packet) { return {
      commit() { calls.push(['upload', packet]); }, dispose() {},
    }; } },
    window: {
      fetch() {}, crypto: {},
      EngineInitialReliefPublication: {create:createInitialReliefPublication},
      EngineGlobalRelief: {
        async load(options) { calls.push(['load', options]); if (rejected) throw Error('fixture unavailable'); return payload; },
        createCameraStream(options) { calls.push(['camera', options]); return camera; },
      },
      EnginePlanetImagery: {
        createGlobalPack: () => 'global pack', createDetailPack: () => 'detail pack',
        create(options) { calls.push(['imagery', options]); return {}; },
      },
    },
  });
  vm.runInContext(joinedPreparation + '\n' + actorInitialization + '\n' + initialization, scope);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.some(call => call[0] === 'upload'), false, 'load completion cannot publish GPU data');
  scope.initialReliefPublication.publish();
  return { scope, calls, elements, payload, camera };
}

test('ordinary Orbit adopts the planetary payload and starts unprotected camera demand after upload', async () => {
  const { scope, calls, payload, camera } = await host();
  assert.deepEqual(calls.map(call => call[0]), ['load', 'imagery', 'upload', 'camera']);
  assert.equal(scope.globalReliefPayload, payload);
  assert.equal(scope.planetCameraRelief, camera);
  assert.equal(scope.forceResetAccumulation, true);
  const options = calls.find(call => call[0] === 'camera')[1];
  assert.equal(options.initial, payload);
  assert.equal(options.protectPrimary, false);
  assert.equal(options.pointDetail, true);
  assert.equal(calls.find(call => call[0] === 'imagery')[1].detailPack, 'detail pack');
});

test('Earth/Rocket retain the existing protected camera owner and detailed photo pack', async () => {
  const existing = {};
  const { scope, calls } = await host({ sceneMode: 'earth', existing });
  assert.equal(scope.planetCameraRelief, existing);
  assert.deepEqual(calls.map(call => call[0]), ['imagery', 'upload']);
  assert.equal(calls[0][1].detailPack, 'detail pack');
});

test('actual ordinary host routes opt-in source metadata and scene lifetime through joined preparation', async () => {
  const preparations = []; let commits = 0;
  const mesh = { prepareRelief(packet, options) { preparations.push({ packet, options }); return { commit() { commits++; }, dispose() {} }; } };
  const { scope, calls, payload } = await host({ mesh });
  assert.equal(preparations.length, 1); assert.equal(commits, 1);
  assert.equal(preparations[0].packet, payload.packet); assert.equal(preparations[0].options.source, payload);
  assert.equal(preparations[0].options.radius, 6371000); assert.equal(preparations[0].options.signal, scope.sceneLifetime.signal);
  assert.equal(calls.some(call => call[0] === 'upload'), false, 'canonical source upload is not used in joined mode');
  assert.equal(scope.globalReliefPayload, payload);
});

test('closed scenes and failed planetary loads do not publish packets or create camera owners', async () => {
  for (const options of [{ closed: true }, { rejected: true }]) {
    const { scope, calls, elements } = await host(options);
    assert.equal(scope.globalReliefPayload, null);
    assert.equal(scope.planetCameraRelief, null);
    assert.equal(calls.some(call => call[0] === 'upload' || call[0] === 'camera'), false);
    if (options.rejected) assert.match(elements[0].textContent, /fixture unavailable/);
  }
});

test('camera owner survives unavailable regional chunks and actor ownership is recovered later', () => {
  const calls = [];
  const scope = vm.createContext({
    rocketMission: false, sceneClosed: false, ACTIVE_SCENE: 'earth', sceneMode: 'earth',
    globalReliefPayload: { overview: {}, relief: {} },
    planetReliefPolicy: { fine: true, point: true }, gravityBody: { center: {}, radius: 6371000 },
    terrainPatch: {}, terrainStream: null, planetReliefStream: null, planetCameraRelief: null,
    window: { fetch() {}, crypto: {}, EngineGlobalRelief: {
      createStream() { calls.push('actor'); return {}; },
      createCameraStream() { calls.push('camera'); return {}; },
    } },
  });
  vm.runInContext(actorInitialization + '\nensurePlanetReliefStreams();', scope);
  assert.deepEqual(calls, ['camera']);
  const camera = scope.planetCameraRelief;
  scope.terrainStream = {};
  vm.runInContext('ensurePlanetReliefStreams(); ensurePlanetReliefStreams();', scope);
  assert.deepEqual(calls, ['camera', 'actor']);
  assert.equal(scope.planetCameraRelief, camera);
  scope.sceneClosed = true; scope.planetCameraRelief = null;
  vm.runInContext('ensurePlanetReliefStreams()', scope);
  assert.deepEqual(calls, ['camera', 'actor']);
});

test('a failed camera constructor is recoverable without discarding the resident surface', () => {
  let fails = true;
  const payload = { overview: {}, relief: {} }, stream = {};
  const scope = vm.createContext({
    rocketMission: false, sceneClosed: false, ACTIVE_SCENE: 'earth', sceneMode: 'earth',
    globalReliefPayload: payload, planetReliefPolicy: { fine: true, point: true },
    gravityBody: { center: {}, radius: 6371000 }, terrainPatch: {}, terrainStream: stream,
    planetReliefStream: null, planetCameraRelief: null,
    window: { fetch() {}, crypto: {}, EngineGlobalRelief: {
      createStream() { return {}; },
      createCameraStream() { if (fails) throw Error('temporary camera initialization failure'); return {}; },
    } },
  });
  vm.runInContext(actorInitialization, scope);
  assert.throws(() => vm.runInContext('ensurePlanetReliefStreams()', scope), /temporary camera/);
  assert.equal(scope.globalReliefPayload, payload); assert.equal(scope.terrainStream, stream);
  fails = false;
  vm.runInContext('ensurePlanetReliefStreams()', scope);
  assert.ok(scope.planetCameraRelief); assert.ok(scope.planetReliefStream);
  assert.equal(scope.globalReliefPayload, payload); assert.equal(scope.terrainStream, stream);
});
