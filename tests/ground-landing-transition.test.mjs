import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';

const source = readFileSync(new URL('../env/browser/scene-menu.js', import.meta.url), 'utf8');
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function host() {
  const calls = [], handlers = new Map(), attrs = new Map();
  const link = { href: 'https://localhost/', setAttribute: (key, value) => attrs.set(key, value),
    removeAttribute: key => attrs.delete(key), addEventListener: (key, fn) => handlers.set(key, fn) };
  const status = { textContent: '' };
  let ready;
  const context = {
    URL, Event, console: { error: (...args) => calls.push(['error', ...args]) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null }, history: { replaceState() {} },
    location: { href: 'https://localhost/ground/', pathname: '/ground/', assign: url => calls.push(['navigate', url]) },
    document: { body: { classList: { add() {} } }, querySelector: () => null, querySelectorAll: () => [],
      getElementById: id => id === 'leaveGroundBtn' ? link : id === 'sceneExitStatus' ? status : null,
      addEventListener: (name, fn) => { if (name === 'DOMContentLoaded') ready = fn; } },
    window: { dispatchEvent: event => calls.push(['event', event.type]),
      EngineSettingsUI: { createSettingsUI: () => ({ elements: { controlsPanel: { addEventListener() {} } } }) },
      EngineSettingsRegistry: { SETTING_BINDINGS: [] }, EngineWaterWeatherControls: { CONTROLS: [] } },
  };
  vm.runInNewContext(source, context);
  ready();
  const click = overrides => handlers.get('click')({ button: 0, currentTarget: link,
    preventDefault: () => calls.push(['prevent']), ...overrides });
  return { api: context.window.EngineSceneMenu, click, calls, status, attrs };
}

test('landing navigation waits for all teardown work while menu controls remain available', async () => {
  const state = host(), first = deferred(), late = deferred();
  state.api.trackTeardown(first.promise);
  const transition = state.click();
  await tick();
  assert.equal(state.attrs.get('aria-busy'), 'true');
  assert.match(state.status.textContent, /GPU/);
  assert.ok(!state.calls.some(call => call[0] === 'navigate'));
  state.api.trackTeardown(late.promise);
  first.resolve();
  await tick();
  assert.ok(!state.calls.some(call => call[0] === 'navigate'));
  await state.click();
  late.resolve();
  await transition;
  assert.deepEqual(state.calls.filter(call => call[0] === 'navigate'), [['navigate', 'https://localhost/']]);
});

test('cleanup rejection prevents unloading; failure remains visible after its promise retires', async () => {
  const state = host(), cleanup = deferred();
  state.api.trackTeardown(cleanup.promise);
  cleanup.reject(new Error('GPU cleanup failed'));
  await tick();
  await state.click();
  assert.ok(!state.calls.some(call => call[0] === 'navigate'));
  assert.match(state.status.textContent, /GPU/);
  assert.equal(state.attrs.has('aria-busy'), false);
  await assert.rejects(state.api.whenIdle(), /GPU cleanup failed/);
});

test('modified exit clicks keep ordinary new-tab browser semantics', async () => {
  const state = host();
  await state.click({ ctrlKey: true });
  assert.deepEqual(state.calls, []);
});

test('scene selection cannot unload pending teardown or race an existing exit', async () => {
  const state = host(), cleanup = deferred();
  state.api.trackTeardown(cleanup.promise);
  const transition = state.api.pickScene('orbit');
  await tick();
  assert.ok(!state.calls.some(call => call[0] === 'navigate'));
  await state.api.pickScene('earth');
  await state.click();
  cleanup.resolve();
  await transition;
  assert.deepEqual(state.calls.filter(call => call[0] === 'navigate'), [['navigate', 'https://localhost/ground/?scene=orbit']]);
});
