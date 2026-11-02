import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createPlanetMeshSceneResidency } from '../engine/terrain/planet-mesh-scene-residency.mjs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
function blockAt(source, marker) {
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  assert.ok(start >= 0 && open > start);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0); return source.slice(start, end);
}
const section = app.indexOf('  if(planetMeshScene&&!primaryPlanetScheduler){');
assert.ok(section >= 0);
const acceptedStart = app.indexOf('const accepted=', section), acceptedEnd = app.indexOf(';', acceptedStart) + 1;
const demandCode = app.slice(acceptedStart, acceptedEnd) + '\n' + blockAt(app.slice(acceptedEnd), 'if(accepted)');

function harness({ height = 10010, ground = 10000, owner } = {}) {
  const scope = { window: {} }, addresses = [], demands = [], samples = [];
  vm.runInNewContext(readFileSync(new URL('../engine/world/terrain-cell.js', import.meta.url), 'utf8'), scope);
  const at = scope.window.EngineTerrainCell.at;
  const accepted = { relief: { sampleHeight(lat, lon) { samples.push([lat, lon]); return ground; } } };
  const geo = { lat: 27.99, lon: 86.9, height };
  Object.assign(scope, {
    gravityBody: { radius: 6371000 }, viewCamPos: { x: 1, y: 2, z: 3 },
    globalReliefPayload: accepted, planetCameraRelief: null, planetViewInterest: { lat: -45, lon: 160 },
    planetViewMetresPerPixel: 10000, fov: 55, renderHeight: 144,
    forceResetAccumulation: false, motionHistory: { resetAll() {} },
    planetMeshScene: owner ?? { request(value) { demands.push(value); }, publish: () => false },
  });
  scope.window.EngineWorld = { worldToGeodetic(position, body) {
    assert.equal(position, scope.viewCamPos); assert.equal(body, scope.gravityBody); return geo;
  } };
  scope.window.EngineTerrainCell = { at(lat, lon, options) { addresses.push({ lat, lon, options: { ...options } }); return at(lat, lon, options); } };
  const step = () => vm.runInNewContext('{\n' + demandCode + '\n}', scope);
  return { scope, accepted, geo, addresses, demands, samples, step };
}
const key = demand => JSON.stringify([demand.radius, demand.refine.map(({ face, level, x, y }) => [face, level, x, y])]);

test('near actual-field clearance makes camera focus and demand invariant to changing aim hits/footprints', () => {
  const g = harness(); let initial;
  for (const [interest, footprint] of [[{ lat: -45, lon: 160 }, 10000], [{ lat: 89, lon: -179 }, .000001],
    [{ lat: -89, lon: 1 }, 1e9], [null, null]]) {
    g.scope.planetViewInterest = interest; g.scope.planetViewMetresPerPixel = footprint; g.step();
    const demand = g.demands.at(-1), address = g.addresses.at(-1);
    assert.equal(demand.source, g.accepted);
    assert.equal(address.lat, g.geo.lat); assert.equal(address.lon, g.geo.lon);
    initial ??= key(demand); assert.equal(key(demand), initial);
  }
  assert.equal(g.geo.height, 10010, 'above-datum altitude exceeds 10km, but source clearance is only 10m');
  assert.deepEqual(g.samples, new Array(4).fill([g.geo.lat, g.geo.lon]));
  const footprint = 10 * Math.tan(55 * Math.PI / 360) / 144;
  const expectedLevel = Math.max(4, Math.min(23, Math.ceil(Math.log2(2 * 6371000 / (16 * Math.max(.01, footprint))))));
  assert.equal(g.demands[0].refine[0].level, expectedLevel);
});

test('clearance floor is symmetric above/below source and does not use mutable centre-ray distance', () => {
  const above = harness({ height: 10000.5 }), below = harness({ height: 9999.5 });
  above.step(); below.step();
  assert.equal(key(above.demands[0]), key(below.demands[0]));
  assert.equal(above.addresses[0].options.cellMeters, below.addresses[0].options.cellMeters);
  const floor = 2 * Math.tan(55 * Math.PI / 360) / 144;
  const level = Math.max(4, Math.min(23, Math.ceil(Math.log2(2 * 6371000 / (16 * Math.max(.01, floor))))));
  assert.equal(above.demands[0].refine[0].level, level);
});

test('far view and exact 10km boundary honor interest/footprint, with camera fallback when interest is absent', () => {
  for (const height of [20000, 30000]) {
    const g = harness({ height }); g.step();
    assert.equal(g.addresses[0].lat, -45); assert.equal(g.addresses[0].lon, 160);
    const first = key(g.demands[0]);
    g.scope.planetViewInterest = { lat: 40, lon: -100 }; g.scope.planetViewMetresPerPixel = 100;
    g.step(); assert.notEqual(key(g.demands[1]), first);
    assert.equal(g.addresses[1].lat, 40); assert.equal(g.addresses[1].lon, -100);
    g.scope.planetViewInterest = null; g.step();
    assert.equal(g.addresses[2].lat, g.geo.lat); assert.equal(g.addresses[2].lon, g.geo.lon);
  }
});

test('near clearance samples the currently accepted camera surface rather than an older global payload', () => {
  const g = harness(), current = { relief: { sampleHeight: () => 10000 } };
  g.scope.globalReliefPayload = { relief: { sampleHeight: () => -10000 } };
  g.scope.planetCameraRelief = { viewSurface: () => current };
  g.step(); assert.equal(g.demands[0].source, current); assert.equal(g.addresses[0].lat, g.geo.lat);
  g.scope.planetCameraRelief = { viewSurface: () => null };
  g.step(); assert.equal(g.demands[1].source, g.scope.globalReliefPayload);
  assert.equal(g.addresses[1].lat, g.scope.planetViewInterest.lat, 'old global source would instead make clearance far');
});

test('actual app demand plus residency status stays one generation/snapshot/cook across static-camera aim changes', async () => {
  const owner = createPlanetMeshSceneResidency({ snapshot: () => ({ owned: true }),
    cook: input => ({ generation: input.generation, radius: input.radius, frame() {} }),
    prepareGpu: () => ({ commit() {}, rollback() {}, dispose() {} }), invalidate() {} });
  const g = harness({ owner }); g.step(); await owner.whenIdle();
  const initial = owner.getStatus();
  for (let i = 0; i < 20; i++) {
    g.scope.planetViewInterest = { lat: i - 10, lon: i * 13 - 170 };
    g.scope.planetViewMetresPerPixel = 2 ** i; g.step(); await owner.whenIdle();
  }
  const state = owner.getStatus();
  assert.equal(state.generation, initial.generation); assert.equal(state.sourceRevision, 1);
  assert.equal(state.lodKey, initial.lodKey); assert.equal(state.snapshotCount, 1); assert.equal(state.cookCount, 1);
  assert.equal(state.state, 'active'); await owner.dispose();
});

test('actual opt-in expression requires loopback Earth, diagnostic frame flag and exact planetMesh=1', () => {
  const expression = app.match(/const planetMeshRequested=([\s\S]*?);/)?.[1]; assert.ok(expression);
  const allowed = { ACTIVE_SCENE: 'earth', rocketMission: false, framePerfEnabled: true,
    location: { hostname: 'localhost', search: '?planetMesh=1' }, URLSearchParams };
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(vm.runInNewContext(expression, { ...allowed, location: { ...allowed.location, hostname } }), true);
  }
  for (const patch of [{ ACTIVE_SCENE: 'orbit' }, { ACTIVE_SCENE: 'lab-room' }, { rocketMission: true },
    { framePerfEnabled: false }, { location: { hostname: 'example.com', search: '?planetMesh=1' } },
    { location: { hostname: 'localhost', search: '' } }, { location: { hostname: 'localhost', search: '?planetMesh=0' } },
    { location: { hostname: 'localhost', search: '?planetMesh=true' } }]) {
    assert.equal(vm.runInNewContext(expression, { ...allowed, ...patch }), false);
  }
});

test('actual retry-handler prefix forwards mesh retry and remains safe when mesh mode is absent', async () => {
  const listener = app.indexOf("listenScene(document.getElementById('terrainRetryBtn')"); assert.ok(listener >= 0);
  const start = app.indexOf('  const button = event.currentTarget;', listener);
  const end = app.indexOf('    ensurePlanetReliefStreams();', start); assert.ok(end > start);
  const prefix = app.slice(start, end), calls = [];
  const scope = { terrainRetryInProgress: false, primaryPlanetScheduler:null };
  for (const name of ['planetImagery', 'planetReliefStream', 'planetCameraRelief', 'planetMeshScene']) {
    scope[name] = { retry() { calls.push(name); } };
  }
  vm.runInNewContext('this.retry=async function(event){\n' + prefix + '\n}finally{}\n};', scope);
  await scope.retry({ currentTarget: { disabled: false } });
  assert.deepEqual(calls, ['planetImagery', 'planetReliefStream', 'planetCameraRelief', 'planetMeshScene']);
  scope.planetMeshScene = null; calls.length = 0;
  await scope.retry({ currentTarget: { disabled: false } });
  assert.deepEqual(calls, ['planetImagery', 'planetReliefStream', 'planetCameraRelief']);
});
