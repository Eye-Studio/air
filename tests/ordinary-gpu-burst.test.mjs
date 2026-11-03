import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const policy = app.slice(app.indexOf('function shouldUseOrdinaryGpuBurst('), app.indexOf('\nfunction createSceneScope()'));
const context = vm.createContext({ URLSearchParams });
vm.runInContext(policy, context);
const query = '?framePerf=1&ordinaryBurst=1&gpuBurst=1&gpuBurstStart=manual';
const admit = (hostname = 'localhost', search = query) => context.shouldUseOrdinaryGpuBurst({ hostname, search });
const camera = Object.fromEntries(['x','y','z','fx','fy','fz','rx','ry','rz','ux','uy','uz'].map(key => [key, 0]));
camera.fov = 70;
const ready = { camera, core: { state: 'ready' }, reflections: { base: 'ready', glossy: 'idle', indirect: 'idle' },
  source: { current: 'single-point-v3', requested: null, state: 'unrequested', error: null, waitingFor: null },
  aerial: { automatic: { requested: true, state: 'active' } } };
const canStart = overrides => context.canStartOrdinaryGpuBurst({ state: ready, stereo: false, compare: false,
  needsAerialRealFrame: false, ...overrides });

test('ordinary GPU burst requires explicit unique local manual admission', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(admit(host), true);
  for (const host of ['airengine.tech', '192.168.2.80', 'localhost.example', '']) assert.equal(admit(host), false);
  for (const key of ['framePerf','ordinaryBurst','gpuBurst','gpuBurstStart']) {
    const p = new URLSearchParams(query);
    p.delete(key); assert.equal(admit('localhost', '?' + p), false, key);
    p.set(key, 'no'); assert.equal(admit('localhost', '?' + p), false, key);
    p.set(key, key === 'gpuBurstStart' ? 'manual' : '1'); p.append(key, p.get(key));
    assert.equal(admit('localhost', '?' + p), false, key);
  }
  for (const suffix of ['&qa=', '&qa=planet-shadows', '&pointPrimary=0', '&pointPrimary=1']) {
    assert.equal(admit('localhost', query + suffix), false);
  }
});

test('start rejects incomplete, invalid, stereo, comparison and preparing consumers', () => {
  assert.equal(canStart(), true);
  for (const key of ['stereo', 'compare', 'needsAerialRealFrame']) assert.equal(canStart({ [key]: true }), false);
  for (const state of [undefined, {}, { ...ready, camera: null }, { ...ready, core: { state: 'compiling' } },
    { ...ready, reflections: { base: 'preparing' } },
    { ...ready, aerial: null }, { ...ready, source: null },
    { ...ready, reflections: { base: 'ready', glossy: 'idle' } },
    ...['queued','compiling','prepared','error'].map(state => ({ ...ready, source: { ...ready.source, state } })),
    { ...ready, source: { ...ready.source, waitingFor: 'active-image' } },
    ...['glossy','indirect'].flatMap(key => ['compiling','error'].map(value => ({ ...ready, reflections: { ...ready.reflections, [key]: value } }))),
    ...['preparing','error'].map(state => ({ ...ready, aerial: { automatic: { requested: true, state } } }))]) {
    assert.ok(!canStart({ state }));
  }
  for (const field of Object.keys(camera)) assert.ok(!canStart({ state: { ...ready, camera: { ...camera, [field]: NaN } } }));
  for (const fov of [0, 180, -1, Infinity]) assert.ok(!canStart({ state: { ...ready, camera: { ...camera, fov } } }));
});

test('ordinary burst preserves natural simulation and ordinary renderer admission', () => {
  assert.match(app, /ACTIVE_SCENE === 'earth' && !rocketMission\s+&& shouldUseOrdinaryGpuBurst/);
  assert.match(app, /const time = precisionQA \? 12\.5 : timeMs \* 0\.001;/);
  assert.match(app, /const characterDt = precisionQA && precisionQAView !== 'lab-turn' \? 0 : dt;/);
  assert.match(app, /const physicsResult = physicsEngine\.stepPlayer\(physicsArgs\);/);
  assert.doesNotMatch(app, /pointBurst|pointPrimary:|FrozenPhysics|ordinaryBurstTime/);
  assert.match(app, /if \(precisionQA\) \{\s+await bootRunStep\('Boot · reflection pipeline warmup'[\s\S]*?setupPrecisionQA\(\);\s+\}\s+if \(gpuBurstQA\)/);
  assert.match(app, /configurationStart: ordinaryBurstStart, configurationEnd: ordinaryBurstSnapshot\(\)/);
  assert.match(app, /framePerf\?\.resetPresentationSamples\(\)/);
  assert.match(app, /const GPU_BURST_FRAME_LIMIT = 240;/);
});

test('awaited character synchronization and precision warmup cannot install controls after abort', () => {
  const warmup = app.indexOf("await bootRunStep('Boot · reflection pipeline warmup'");
  const guard = 'if (sceneClosed || sceneLifetime.signal.aborted) return;';
  assert.ok(app.slice(warmup - 120, warmup).includes(guard));
  const setup = app.indexOf('setupPrecisionQA();', warmup);
  assert.ok(app.slice(warmup, setup).includes(guard));
  const run = new Function('sceneClosed', 'sceneLifetime', `${guard} return 'installed';`);
  assert.equal(run(true, { signal: { aborted: false } }), undefined);
  assert.equal(run(false, { signal: { aborted: true } }), undefined);
  assert.equal(run(false, { signal: { aborted: false } }), 'installed');
});
