import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('../env/browser/app.js');
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  const end = app.indexOf('\nfunction ', start + 1);
  assert.ok(start >= 0 && end > start, name);
  return app.slice(start, end);
}
const start = app.indexOf('  const measuredExposure = autoISO');
const end = app.indexOf('  renderCameraHud(', start);
assert.ok(start >= 0 && end > start);
const exposureStep = new vm.Script(`{${app.slice(start, end)}}`);

function fixture({ autoISO = true, gpuExposureEnabled = true, meter = null,
  cameraMode = 'free', sphereCount = 40 } = {}) {
  const counts = { rays: 0, boxes: 0, spheres: 0, sun: 0, meter: 0 };
  const state = { window: {}, Math, autoISO, gpuExposureEnabled, cameraMode,
    sceneMode: 'earth', enableSun: true, sunIntensity: 36,
    enableAtmosphere: true, atmosphereDensity: 1,
    gravityBody: { center: { x: 0, y: 0, z: 0 }, radius: 6371000 },
    spheres: Array.from({ length: sphereCount }, () => ({ pos: { x: 0, y: 0, z: 0 }, radius: 1 })),
    sceneObjects: [{ type: 'box' }, { type: 'box' }, { type: 'box' }, { type: 'other' }],
    viewCamPos: { x: 0, y: 6371010, z: 0 }, fwd: { x: 0, y: 0, z: 1 },
    sunDir: { x: 0, y: 1, z: 0 }, headlamp: { enabled: false },
    performance: { now: () => 10000 },
    rhi: { getSceneLuminance: () => { counts.meter++; return meter; } },
    virtualFStop: 5.6, virtualISO: 100, virtualFocalMm: 0, virtualApertureMm: 0,
    exposureSceneLuma: 0.24, currentExposure: 1, effectiveFov: 60,
    apertureSlider: { value: '50' }, dt: 1 / 60, timeMs:10000,
  };
  const context = vm.createContext(state);
  vm.runInContext(read('../engine/world.js'), context);
  vm.runInContext(read('../engine/visibility.js'), context);
  const world = state.window.EngineWorld;
  Object.assign(state, world, world.constants);
  // Intersection ports count attempted work, including misses; no early-hit shortcut.
  state.intersectBoxJS = () => { counts.boxes++; return -1; };
  state.intersectSphereJS = () => { counts.spheres++; return -1; };
  state.getBodyUp = pos => world.getUpAt(pos, state.gravityBody.center);
  const visibility = state.window.EngineVisibility.createVisibility({
    world: { gravityBody: state.gravityBody, SUN_ANGULAR_RADIUS: 0.00465,
      MAX_SPHERES: state.MAX_SPHERES },
    scene: state, math: world,
    intersectBoxJS: state.intersectBoxJS, intersectSphereJS: state.intersectSphereJS,
  });
  state.sunVisibilityFromCameraJS = (...args) => {
    counts.sun++;
    return visibility.sunVisibilityFromCameraJS(...args);
  };
  const forbidden = new Proxy({}, { get() { throw new Error('unexpected terrain access'); } });
  state.terrainPatch = forbidden;
  state.terrainStream = forbidden;
  state.planetViewRayQuery = () => { throw new Error('unexpected terrain ray'); };
  vm.runInContext(['raySceneOcclusionDistance', 'estimateLocalSkyOpenness',
    'estimateCameraSceneLuminance'].map(extract).join('\n'), context);
  const ray = state.raySceneOcclusionDistance;
  state.raySceneOcclusionDistance = (...args) => { counts.rays++; return ray(...args); };
  return { state, counts, step: () => exposureStep.runInContext(context) };
}

test('actual autoISO fallback repeats six bounded primitive scans each unmetered frame', () => {
  const f = fixture();
  assert.equal(f.state.MAX_SPHERES, 32);
  for (let i = 0; i < 120; i++) f.step();
  assert.deepEqual(f.counts, {
    rays: 720, boxes: 2160, spheres: 23760, sun: 120, meter: 120,
  });
  assert.ok(Number.isFinite(f.state.currentExposure));
});

test('actual fallback honors player skip and actual resident sphere count', () => {
  const f = fixture({ cameraMode: 'ball', sphereCount: 2 });
  f.step();
  assert.deepEqual(f.counts, { rays: 6, boxes: 18, spheres: 12, sun: 1, meter: 1 });
});

test('fresh GPU metering bypasses all CPU estimator rays', () => {
  const f = fixture({ meter: { luminance: 0.24, measuredAt: 9999 } });
  for (let i = 0; i < 120; i++) f.step();
  assert.deepEqual(f.counts, { rays: 0, boxes: 0, spheres: 0, sun: 0, meter: 120 });
});

test('meter age at 3000ms or disabled GPU metering restores per-frame fallback', () => {
  for (const options of [
    { meter: { luminance: 0.24, measuredAt: 7000 } },
    { gpuExposureEnabled: false, meter: { luminance: 0.24, measuredAt: 9999 } },
  ]) {
    const f = fixture(options);
    f.step();
    f.step();
    assert.equal(f.counts.rays, 12);
    assert.equal(f.counts.boxes, 36);
    assert.equal(f.counts.spheres, 396);
    assert.equal(f.counts.meter, options.gpuExposureEnabled === false ? 0 : 2);
  }
});

test('manual exposure does not read GPU metering or execute fallback scans', () => {
  const f = fixture({ autoISO: false });
  f.step();
  assert.deepEqual(f.counts, { rays: 0, boxes: 0, spheres: 0, sun: 0, meter: 0 });
});
