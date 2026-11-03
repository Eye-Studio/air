import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { installCameraMotionQA } from '../env/browser/camera-motion-qa.mjs';

const route = '?cameraMotionQA=1&scene=earth&framePerf=1';
function fixture(options = {}) {
  const dom = new JSDOM('', { url: `http://localhost/${route}` });
  const document = dom.window.document;
  const controller = new dom.window.AbortController();
  const driver = installCameraMotionQA({ location: dom.window.location, document,
    signal: controller.signal, ...options });
  const buttons = document.querySelectorAll('button');
  return { dom, document, controller, driver, start: buttons[0], stop: buttons[1],
    status: () => JSON.parse(document.getElementById('cameraMotionQAStatus').textContent) };
}
const keys = Object.freeze({ KeyW: false });
const input = (dt = 0.01, mode = 'free', realKeys = keys) => ({ dt, mode, keys: realKeys });

test('gate is exact, unique and inert without touching document or event dependencies', () => {
  const dom = new JSDOM('');
  const forbidden = new Proxy({}, { get() { assert.fail('dependency touched before gate'); } });
  for (const hostname of ['example.com', 'localhost.evil', 'LOCALHOST', '::1', '127.0.0.2', '']) {
    assert.equal(installCameraMotionQA({ location: { hostname, search: route },
      document: forbidden, signal: forbidden }), null);
  }
  for (const search of ['', '?scene=earth&framePerf=1', route + '&qa', route + '&qa=0',
    route + '&cameraMotionQA=1', route + '&scene=earth', route + '&framePerf=1',
    route.replace('QA=1', 'QA=0'), route.replace('earth', 'orbit'), route.replace('Perf=1', 'Perf=0')]) {
    assert.equal(installCameraMotionQA({ location: { hostname: 'localhost', search },
      document: forbidden, signal: forbidden }), null);
  }
  assert.equal(dom.window.document.body.children.length, 0);
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    const driver = installCameraMotionQA({ location: { hostname, search: route }, document: dom.window.document });
    assert.ok(driver);
    driver.dispose();
  }
  dom.window.close();
});

test('valid route guards dependencies and already-aborted installation creates no UI', () => {
  const f = fixture();
  f.driver.dispose();
  f.controller.abort();
  assert.equal(installCameraMotionQA({ location: f.dom.window.location,
    document: new Proxy({}, { get() { assert.fail('aborted document read'); } }),
    signal: f.controller.signal }), null);
  for (const document of [{}, { body: {} }]) {
    assert.equal(installCameraMotionQA({ location: f.dom.window.location, document }), null);
  }
  assert.equal(f.document.body.children.length, 0);
  f.dom.window.close();
});

test('idle passthrough, visible JSON, exact controls, and frozen 24/6/18 sequence', () => {
  const f = fixture();
  assert.ok(Object.isFrozen(f.driver));
  assert.equal(f.start.textContent, 'Run camera motion (48 input ticks)');
  assert.equal(f.stop.textContent, 'Stop');
  assert.equal(f.document.querySelector('section').id, 'cameraMotionQA');
  assert.equal(f.document.querySelector('pre').hidden, false);
  assert.deepEqual(f.status(), { state: 'idle', inputTicks: 0, totalTicks: 48, simulatedSeconds: 0, reason: null });
  assert.equal(f.driver.sample(input()), keys);
  f.start.click();
  const outputs = Array.from({ length: 48 }, () => f.driver.sample(input()));
  outputs.forEach((value, index) => {
    assert.ok(Object.isFrozen(value));
    assert.deepEqual(value, index < 24 ? { KeyD: true } : index < 30 ? { ArrowRight: true } : {});
    assert.equal(value, outputs[index < 24 ? 0 : index < 30 ? 24 : 30]);
  });
  assert.equal(f.status().state, 'complete');
  assert.equal(f.status().inputTicks, 48);
  assert.ok(Math.abs(f.status().simulatedSeconds - 0.48) < 1e-12);
  assert.equal(f.driver.sample(input()), keys);
  f.driver.dispose();
  f.dom.window.close();
});

test('zero dt pauses; start resets counters; stop cancels and inactive preserves identity', () => {
  const f = fixture();
  f.start.click();
  assert.equal(f.driver.sample(input(0)), keys);
  assert.equal(f.status().inputTicks, 0);
  f.driver.sample(input(0.05));
  assert.equal(f.status().simulatedSeconds, 0.05);
  f.start.click();
  assert.deepEqual(f.status(), { state: 'running', inputTicks: 0, totalTicks: 48, simulatedSeconds: 0, reason: null });
  f.stop.click();
  assert.equal(f.status().state, 'cancelled');
  assert.equal(f.status().reason, 'stopped');
  assert.equal(f.driver.sample(input()), keys);
  f.driver.dispose();
  f.dom.window.close();
});

test('any true real key wins without mutating input or dispatching keyboard events', () => {
  const f = fixture();
  let keyboardEvents = 0;
  f.document.addEventListener('keydown', () => keyboardEvents++);
  f.document.addEventListener('keyup', () => keyboardEvents++);
  for (const key of ['KeyD', 'ArrowRight', 'ShiftLeft', 'UnrelatedKey']) {
    f.start.click();
    f.driver.sample(input());
    const realKeys = Object.freeze({ [key]: true, KeyW: false });
    const args = Object.freeze(input(0.01, 'free', realKeys));
    assert.equal(f.driver.sample(args), realKeys);
    assert.deepEqual(realKeys, { [key]: true, KeyW: false });
    assert.equal(f.status().reason, 'manual-input');
    assert.equal(f.status().inputTicks, 1);
  }
  assert.equal(keyboardEvents, 0);
  f.driver.dispose();
  f.dom.window.close();
});

test('mode changes and invalid dt cancel, while dt zero never consumes a tick', () => {
  const f = fixture();
  for (const dt of [-1, NaN, Infinity, -Infinity, 0.050001, undefined, null, '0.01']) {
    f.start.click();
    assert.equal(f.driver.sample({ dt, mode: 'free', keys }), keys);
    assert.equal(f.status().reason, 'invalid-dt');
    assert.equal(f.status().inputTicks, 0);
  }
  for (const mode of ['follow', undefined, 'FREE']) {
    f.start.click();
    assert.equal(f.driver.sample({ dt: 0, mode, keys }), keys);
    assert.equal(f.status().reason, 'mode-not-free');
  }
  f.driver.dispose();
  f.dom.window.close();
});

test('abort removes UI and listeners and permanently disables retained controls', () => {
  const f = fixture();
  f.start.click();
  f.driver.sample(input());
  const status = f.document.getElementById('cameraMotionQAStatus');
  f.controller.abort();
  assert.equal(f.document.getElementById('cameraMotionQA'), null);
  const finalStatus = status.textContent;
  assert.equal(JSON.parse(finalStatus).reason, 'aborted');
  f.start.click();
  f.stop.click();
  assert.equal(status.textContent, finalStatus);
  assert.equal(f.driver.sample(input()), keys);
  f.driver.dispose();
  f.dom.window.close();
});

test('dispose is idempotent and detached start/stop cannot restart or update status', () => {
  const f = fixture();
  const status = f.document.getElementById('cameraMotionQAStatus');
  f.driver.dispose();
  f.driver.dispose();
  f.controller.abort();
  assert.equal(f.document.body.children.length, 0);
  const finalStatus = status.textContent;
  f.start.click();
  f.stop.click();
  assert.equal(status.textContent, finalStatus);
  assert.equal(f.driver.sample(input()), keys);
  f.dom.window.close();
});
