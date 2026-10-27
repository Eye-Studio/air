import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const boot = source.slice(source.indexOf('async function boot()'));
const start = boot.indexOf('    if (planetReliefPolicy.global) {');
const end = boot.indexOf('    if (window.EngineCharacterReady) {', start);
assert.ok(start >= 0 && end > start);
const initialization = boot.slice(start, end);
const actorStart = source.indexOf('        if (globalReliefPayload?.overview && planetReliefPolicy.fine) {');
const actorEnd = source.indexOf('      } catch (error) {', actorStart);
assert.ok(actorStart >= 0 && actorEnd > actorStart);
const actorInitialization = source.slice(actorStart, actorEnd);

test('Rocket keeps the mission primary immutable while Earth retains transactional actor migration', () => {
  for (const rocketMission of [false, true]) {
    const calls = [];
    const scope = vm.createContext({
      rocketMission, globalReliefPayload: { overview: {}, relief: {} },
      planetReliefPolicy: { fine: true, point: true }, gravityBody: { center: {}, radius: 6371000 },
      terrainPatch: {}, terrainStream: {}, planetReliefStream: null, planetCameraRelief: null,
      window: { fetch() {}, crypto: {}, EngineGlobalRelief: {
        createStream(options) { calls.push(['actor', options]); return 'actor'; },
        createCameraStream(options) { calls.push(['camera', options]); return 'camera'; },
      } },
    });
    vm.runInContext(actorInitialization, scope);
    assert.equal(scope.planetReliefStream, rocketMission ? null : 'actor');
    assert.equal(scope.planetCameraRelief, 'camera');
    assert.equal(calls.at(-1)[1].pointDetail, true);
    assert.equal(calls.at(-1)[1].protectPrimary, undefined, 'ground scenes keep default exact primary protection');
  }
});

async function host({ sceneMode = 'orbit', existing = null, closed = false, rejected = false } = {}) {
  const payload = { packet: new Float32Array([1]), source: 'verified fixture', overview: {}, relief: {} };
  const calls = [], elements = [];
  const camera = {};
  const scope = vm.createContext({
    planetReliefPolicy: { global: true, fine: true, point: true },
    sceneMode, globalReliefPayload: sceneMode === 'earth' ? payload : null,
    planetCameraRelief: existing, sceneClosed: closed, forceResetAccumulation: false,
    sceneLifetime: new AbortController(), gravityBody: { radius: 6371000 },
    document: { createElement() { return { style: {} }; }, body: { append(value) { elements.push(value); } } },
    rhi: { uploadGlobalRelief(packet) { calls.push(['upload', packet]); } },
    window: {
      fetch() {}, crypto: {},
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
  vm.runInContext(initialization, scope);
  await new Promise(resolve => setImmediate(resolve));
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

test('closed scenes and failed planetary loads do not publish packets or create camera owners', async () => {
  for (const options of [{ closed: true }, { rejected: true }]) {
    const { scope, calls, elements } = await host(options);
    assert.equal(scope.globalReliefPayload, null);
    assert.equal(scope.planetCameraRelief, null);
    assert.equal(calls.some(call => call[0] === 'upload' || call[0] === 'camera'), false);
    if (options.rejected) assert.match(elements[0].textContent, /fixture unavailable/);
  }
});
