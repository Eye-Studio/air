import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const begin = source.indexOf('let terrainRetryInProgress = false;');
const end = source.indexOf('function updateTerrainDebugHud()', begin);
assert.ok(begin >= 0 && end > begin);

test('geographic retry is available for Orbit imagery failures, localized and disabled during IO', () => {
  let hidden = true;
  const button = { classList: { toggle(name, value) { assert.equal(name, 'hidden'); hidden = value; } } };
  const scope = vm.createContext({
    document: { getElementById: () => button }, ACTIVE_SCENE: 'orbit',
    planetImagery: { stats: () => ({ failedWindows: 1, pending: false }) },
    terrainStream: null, planetReliefStream: null, planetCameraRelief: null,planetMeshScene:null, terrainActivation: {},
    window: { EngineSettingsLocale: { getLanguage: () => 'ru', translate: key => `localized:${key}` } },
  });
  vm.runInContext(source.slice(begin, end), scope);
  vm.runInContext('updateTerrainRetryButton()', scope);
  assert.equal(hidden, false); assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'localized:Retry geographic data');
  scope.planetImagery = { stats: () => ({ sourceUnavailable: true, pending: true }) };
  vm.runInContext('updateTerrainRetryButton()', scope);
  assert.equal(hidden, false); assert.equal(button.disabled, true);
  scope.planetImagery = { stats: () => ({ sourceUnavailable: false }) };
  vm.runInContext('updateTerrainRetryButton()', scope); assert.equal(hidden, true);
  scope.planetCameraRelief = { stats: () => ({ error: 'point source unavailable' }) };
  vm.runInContext('updateTerrainRetryButton()', scope); assert.equal(hidden, false);
  scope.planetCameraRelief=null;scope.planetMeshScene={getStatus:()=>({state:'error',error:null})};
  vm.runInContext('updateTerrainRetryButton()', scope);assert.equal(hidden,false,'mesh failures expose retry even for a falsy thrown value');
  scope.ACTIVE_SCENE = 'lab-room';
  vm.runInContext('updateTerrainRetryButton()', scope); assert.equal(hidden, true);
});

test('geographic retry reconstructs missing camera and actor streams after regional recovery', async () => {
  const ownerStart = source.indexOf('function ensurePlanetReliefStreams() {');
  const listenerStart = source.indexOf("listenScene(document.getElementById('terrainRetryBtn'), 'click'");
  const listenerEnd = source.indexOf('\nfunction updatePhysicsBackendStatus', listenerStart);
  assert.ok(ownerStart >= 0 && listenerStart > ownerStart && listenerEnd > listenerStart);
  const calls = [];
  let listener, failRegional = true;
  const button = { disabled: false };
  const scope = vm.createContext({
    sceneClosed: false, sceneMode: 'earth', ACTIVE_SCENE: 'earth', rocketMission: false,
    listenScene: (target, ...args) => target.addEventListener(...args),
    globalReliefPayload: { overview: {}, relief: {} }, planetReliefPolicy: { fine: true, point: true },
    gravityBody: { center: {}, radius: 6371000 }, terrainPatch: {}, terrainStream: null,
    planetCameraRelief: null, planetReliefStream: null, planetImagery: null,planetMeshScene:null,primaryPlanetScheduler:null,
    terrainRetryInProgress: false, terrainActivation: {}, updateTerrainDebugHud() {},
    updateTerrainRetryButton() {},
    document: { getElementById() { return { addEventListener(event, callback) { listener = callback; } }; } },
    window: { fetch() {}, crypto: {}, EngineGlobalRelief: {
      createCameraStream() { calls.push('camera'); return { retry() { calls.push('retry-camera'); } }; },
      createStream() { calls.push('actor'); return { retry() { calls.push('retry-actor'); } }; },
    }, EngineBrowserTerrainStream: { async create() {
      calls.push('regional'); if (failRegional) throw Error('temporary region failure');
      return { retryFailed() { calls.push('retry-regional'); } };
    } } },
  });
  vm.runInContext(source.slice(ownerStart, begin) + source.slice(listenerStart, listenerEnd), scope);
  await listener({ currentTarget: button });
  assert.deepEqual(calls, ['camera', 'regional']);
  assert.ok(scope.planetCameraRelief, 'camera is independent even while regional chunks fail');
  assert.equal(scope.planetReliefStream, null);
  assert.match(scope.terrainActivation.error, /temporary region failure/);
  assert.equal(button.disabled, false); assert.equal(scope.terrainRetryInProgress, false);
  failRegional = false;
  await listener({ currentTarget: button });
  assert.deepEqual(calls, ['camera', 'regional', 'retry-camera', 'regional', 'actor']);
  assert.ok(scope.planetReliefStream); assert.equal(scope.terrainActivation.error, null);
  await listener({ currentTarget: button });
  assert.deepEqual(calls.slice(-3), ['retry-actor', 'retry-camera', 'retry-regional']);
  assert.equal(calls.filter(value => value === 'camera').length, 1);
  assert.equal(calls.filter(value => value === 'actor').length, 1);
});
