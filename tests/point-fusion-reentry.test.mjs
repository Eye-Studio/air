import test from 'node:test';
import assert from 'node:assert/strict';
import {getPointFusionFrameTap} from './helpers/point-fusion-reentry.mjs';
import {installFrameTargetTap} from './helpers/frame-target-tap.mjs';

const fixedURL = 'https://localhost:5173/?qa=planet-shadows&scene=earth&sceneSeed=4278610&pixelScale=0.5&custom=keep#point-fusion-all';
const scriptPaths = ['/tests/point-fusion-webgpu.js', '/tests/point-fusion-rhi.js'];
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return {promise, resolve};
};

// Minimal DOM/lifecycle stubs: scripts are never fetched or evaluated.
function fixture() {
  const events = [], statuses = [], scripts = [], elements = new Map();
  const element = tagName => ({
    tagName, disabled: false, textContent: '', children: [], parentElement: null,
    prepend(child) {
      child.remove(); this.children.unshift(child); child.parentElement = this;
      if (child.id) elements.set(child.id, child);
    },
    append(child) {
      child.remove(); this.children.push(child); child.parentElement = this;
      if (child.id) elements.set(child.id, child);
      if (child.tagName === 'script') {
        scripts.push(child);
        const path = new URL(child.src, host.location.href).pathname;
        events.push(['script', path]);
        queueMicrotask(() => {
          if (f.scriptFailure === path) child.onerror();
          else { events.push(['loaded', path]); child.onload(); }
        });
      }
    },
    remove() {
      if (this.parentElement) {
        const siblings = this.parentElement.children, index = siblings.indexOf(this);
        if (index !== -1) siblings.splice(index, 1);
        this.parentElement = null;
      }
      if (this.id && elements.get(this.id) === this) elements.delete(this.id);
    },
    click() { if (!this.disabled) return this.onclick?.(); },
  });
  const panel = element('section'), status = element('output'), back = element('button');
  status.id = 'signalCaptureStatus'; panel.append(status);
  back.id = 'backToMenuBtn'; elements.set(back.id, back);
  const host = {
    location: {href: fixedURL},
    document: {head: element('head'), getElementById: id => elements.get(id) ?? null,
      createElement: element},
    history: {replaceState(...args) {
      events.push(['restore', ...args]); host.location.href = args[2];
    }},
    EngineSceneMenu: {async whenIdle() {
      assert.equal(this, host.EngineSceneMenu);
      events.push(['idle']);
      if (f.idleFailure) throw f.idleFailure;
      if (f.idleGate) await f.idleGate.promise;
      events.push(['idle-ready']);
    }},
    EngineBrowserSceneHost: {async start() {
      assert.equal(this, host.EngineBrowserSceneHost);
      events.push(['start', host.location.href]);
      if (f.startFailure) throw f.startFailure;
      if (f.startGate) await f.startGate.promise;
      events.push(['started']);
    }},
  };
  back.onclick = () => {
    events.push(['back']);
    if (f.backFailure) throw f.backFailure;
    host.location.href = 'https://localhost:5173/?scene=menu';
  };
  let source = {createWebGPUFrameTargets() {
    return {dispatchProRender() {}, dispose() {}};
  }};
  Object.defineProperty(host, 'EngineWebGPUFrameTargets', {
    configurable: true, get() { return source; }, set(value) { source = value; },
  });
  const device = {};
  const f = {host, device, events, statuses, scripts, elements, panel, status, back,
    report(value) { statuses.push(value); },
    button: () => elements.get('pointFusionReenter'),
  };
  return f;
}

test('reentry waits for idle, reloads only the two staged scripts in order, restores fixed QA URL, then starts', async () => {
  const f = fixture();
  f.idleGate = deferred(); f.startGate = deferred();
  assert.equal(getPointFusionFrameTap(f.host, f.device, f.report), null);
  const button = f.button(), running = button.click();
  assert.equal(button.disabled, true);
  assert.deepEqual(f.events, [['back'], ['idle']]);
  assert.equal(f.scripts.length, 0, 'RHI must not rebind while teardown is pending');
  assert.equal(button.click(), undefined, 'disabled DOM button cannot start a second reentry');
  f.idleGate.resolve();
  // Wait deterministically for start without any wall-time sleep or browser.
  for (let n = 0; n < 10 && !f.events.some(event => event[0] === 'start'); n++) await Promise.resolve();
  assert.deepEqual(f.events.map(event => event[0]), [
    'back', 'idle', 'idle-ready', 'script', 'loaded', 'script', 'loaded', 'restore', 'start',
  ]);
  assert.equal(button.disabled, true);
  assert.deepEqual(f.scripts.map(script => new URL(script.src, fixedURL).pathname), scriptPaths);
  for (const script of f.scripts) {
    assert.match(new URL(script.src, fixedURL).searchParams.get('revision'), /^\d+$/);
    assert.equal(script.parentElement, null, 'loaded script node must be retired');
  }
  const restored = f.events.find(event => event[0] === 'restore');
  assert.deepEqual(restored.slice(1, 3), [null, '']);
  const expected = new URL(fixedURL); expected.searchParams.set('scene', 'earth');
  assert.equal(restored[3], expected.href);
  assert.equal(f.events.at(-1)[1], expected.href);
  assert.equal(f.statuses[0].reentering, true);
  f.startGate.resolve(); await running;
  assert.equal(f.statuses.at(-1).reentered, true);
  assert.equal(button.disabled, false);
  assert.equal(f.host.document.head.children.length, 0);
});

test('route preservation retains all QA settings/hash while forcing only scene=earth', async () => {
  const f = fixture();
  f.host.location.href = fixedURL.replace('scene=earth', 'scene=lab');
  const original = new URL(f.host.location.href);
  getPointFusionFrameTap(f.host, f.device, f.report);
  await f.button().click();
  const actual = new URL(f.host.location.href);
  assert.equal(actual.hash, original.hash);
  assert.equal(actual.origin, original.origin);
  for (const [key, value] of original.searchParams) {
    assert.equal(actual.searchParams.get(key), key === 'scene' ? 'earth' : value, key);
  }
  assert.equal(actual.searchParams.size, original.searchParams.size);
});

test('wrong QA/hash routes reject before teardown, script loading, or history mutation', async () => {
  for (const url of [fixedURL.replace('#point-fusion-all', '#point-fusion'),
    fixedURL.replace('qa=planet-shadows', 'qa=other'),
    fixedURL.replace('qa=planet-shadows&', '')]) {
    const f = fixture(); f.host.location.href = url;
    getPointFusionFrameTap(f.host, f.device, f.report);
    await f.button().click();
    assert.deepEqual(f.events, []);
    assert.equal(f.host.location.href, url);
    assert.equal(f.statuses.length, 1);
    assert.equal(f.statuses[0].pass, false);
    assert.match(f.statuses[0].error, /Fixed Earth QA route required/);
    assert.equal(f.button().disabled, false);
  }
});

test('unavailable lifecycle rejects before teardown and re-enables button', async () => {
  for (const remove of [f => f.elements.delete('backToMenuBtn'),
    f => { delete f.host.EngineSceneMenu.whenIdle; },
    f => { delete f.host.EngineBrowserSceneHost.start; }]) {
    const f = fixture(); remove(f);
    getPointFusionFrameTap(f.host, f.device, f.report);
    await f.button().click();
    assert.deepEqual(f.events, []);
    assert.match(f.statuses.at(-1).error, /Scene lifecycle unavailable/);
    assert.equal(f.button().disabled, false);
  }
});

test('back/idle errors stop reentry before script loads and report failure', async () => {
  for (const stage of ['back', 'idle']) {
    const f = fixture(); f[stage + 'Failure'] = Error(stage + ' failed');
    getPointFusionFrameTap(f.host, f.device, f.report);
    await f.button().click();
    assert.equal(f.scripts.length, 0);
    assert.equal(f.events.some(event => event[0] === 'restore' || event[0] === 'start'), false);
    assert.equal(f.statuses.at(-1).pass, false);
    assert.match(f.statuses.at(-1).error, new RegExp(stage + ' failed'));
    assert.equal(f.button().disabled, false);
  }
});

test('either staged-script failure removes script node, prevents start, and permits retry', async () => {
  for (const path of scriptPaths) {
    const f = fixture(); f.scriptFailure = path;
    getPointFusionFrameTap(f.host, f.device, f.report);
    const button = f.button();
    await button.click();
    assert.equal(f.scripts.length, scriptPaths.indexOf(path) + 1);
    assert.ok(f.scripts.every(script => script.parentElement === null));
    assert.equal(f.host.document.head.children.length, 0);
    assert.equal(f.events.some(event => event[0] === 'restore' || event[0] === 'start'), false);
    assert.equal(f.statuses.at(-1).pass, false);
    assert.ok(f.statuses.at(-1).error.includes('QA RHI rebind failed: ' + path));
    assert.equal(button.disabled, false);
    f.scriptFailure = null; f.host.location.href = fixedURL;
    await button.click();
    assert.equal(f.statuses.at(-1).reentered, true);
    assert.equal(button.disabled, false);
  }
});

test('start rejection is reported after restored route and button is re-enabled', async () => {
  const f = fixture(); f.startFailure = Error('start failed');
  getPointFusionFrameTap(f.host, f.device, f.report);
  await f.button().click();
  assert.deepEqual(f.events.slice(-2).map(event => event[0]), ['restore', 'start']);
  assert.equal(new URL(f.host.location.href).hash, '#point-fusion-all');
  assert.equal(f.statuses.at(-1).pass, false);
  assert.match(f.statuses.at(-1).error, /start failed/);
  assert.equal(f.statuses.some(status => status.reentered), false);
  assert.equal(f.button().disabled, false);
});

test('repeated requests reuse/update one button and replace its stale status callback', async () => {
  const f = fixture(), oldStatuses = [];
  getPointFusionFrameTap(f.host, f.device, value => oldStatuses.push(value));
  const button = f.button(), oldHandler = button.onclick;
  button.textContent = 'stale label';
  getPointFusionFrameTap(f.host, f.device, f.report);
  assert.equal(f.button(), button);
  assert.notEqual(button.onclick, oldHandler);
  assert.match(button.textContent, /Re-enter same QA scene/);
  assert.equal(f.panel.children.filter(child => child.id === button.id).length, 1);
  assert.equal(f.panel.children[0], button);
  await button.click();
  assert.deepEqual(oldStatuses, []);
  assert.equal(f.statuses.at(-1).reentered, true);
});

test('existing live tap returns immediately, removes stale button, and never reenters', () => {
  const f = fixture();
  getPointFusionFrameTap(f.host, f.device, f.report);
  const button = f.button();
  const target = f.host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({device: f.device});
  const tap = installFrameTargetTap(f.host).current(f.device);
  f.elements.delete('signalCaptureStatus');
  assert.equal(getPointFusionFrameTap(f.host, f.device, f.report), tap);
  assert.equal(f.button(), undefined);
  assert.equal(button.parentElement, null);
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.statuses, []);
  target.dispose();
});

test('missing QA panel rejects without adding controls or touching scene lifecycle', () => {
  const f = fixture(); f.elements.delete('signalCaptureStatus');
  assert.throws(() => getPointFusionFrameTap(f.host, f.device, f.report), /QA panel missing/);
  assert.equal(f.button(), undefined);
  assert.deepEqual(f.events, []);
});
