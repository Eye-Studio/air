import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM, VirtualConsole } from 'jsdom';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const start = app.indexOf('function resolvePrecisionQAMaterialDebug(');
const end = app.indexOf('async function boot()', start);
assert.ok(start >= 0 && end > start);
const helperStart = app.indexOf('function appendPrecisionQANodes(');
const helperEnd = app.indexOf('function setupPrecisionQA()', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart);
const functions = app.slice(helperStart, helperEnd) + app.slice(start, end);
const modes = [['Shaded', false], ['Albedo', true], ['Visor mask', 'visor-mask'], ['Normals', 'normal-view']];
const views = ['lab-back', 'lab-albedo', 'lab-visor-mask', 'lab-normal-view'];

function mount(view, enabled = true) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'http://127.0.0.1/?qa=' + view, virtualConsole,
  });
  // Navigation is not part of this API. Do not overwrite JSDOM's unforgeable Location.
  const navigation = new Proxy({}, {
    get(_, key) { throw new Error('Unexpected navigation read: ' + String(key)); },
    set() { throw new Error('Unexpected navigation write'); },
  });
  const context = {
    AbortController, sceneLifetime: new AbortController(),
    document: dom.window.document, location: navigation, window: { location: navigation },
    precisionQA: enabled, precisionQAView: view, precisionQAMaterialDebug: undefined,
    freeCamPos: { x: 1, y: 2, z: 3 }, precisionQAFrameTimes: [12.5],
  };
  vm.runInNewContext(functions + '\n panel = setupPrecisionQAMaterialDebugSwitcher();', context);
  return { dom, context, errors };
}

test('front material QA initializes from the route and all four live choices update status', () => {
  for (let index = 0; index < views.length; index++) {
    const { dom, context, errors } = mount(views[index]);
    try {
      const panel = context.panel;
      assert.ok(panel);
      assert.equal(panel.getAttribute('aria-label'), 'Character material diagnostics');
      assert.equal(context.precisionQAMaterialDebug, modes[index][1]);
      const buttons = [...panel.querySelectorAll('button')];
      assert.deepEqual(buttons.map(button => button.textContent), modes.map(([label]) => label));
      const check = (label, value) => {
        assert.equal(context.precisionQAMaterialDebug, value);
        assert.equal(panel.querySelector('#precisionQaMaterialDebugStatus').textContent, label);
        for (const button of buttons) {
          assert.equal(button.getAttribute('aria-pressed'), String(button.textContent === label));
          assert.equal(button.type, 'button');
        }
      };
      check(...modes[index]);
      const url = dom.window.location.href;
      for (const [label, value] of modes) {
        buttons.find(button => button.textContent === label).click();
        check(label, value);
      }
      assert.equal(dom.window.location.href, url);
      assert.deepEqual(context.freeCamPos, { x: 1, y: 2, z: 3 });
      assert.deepEqual(context.precisionQAFrameTimes, [12.5]);
      assert.equal(context.precisionQAView, views[index]);
      assert.equal(errors.length, 0);
      assert.equal(panel.isConnected, true);
      context.sceneLifetime.abort();
      assert.equal(panel.isConnected, false);
      assert.equal(dom.window.document.querySelector('#precisionQaMaterialDebug'), null);
    } finally { dom.window.close(); }
  }
});

test('ordinary game and rear/non-lab routes cannot mount the material switcher', () => {
  for (const [view, enabled] of [
    ['lab-back', false], ['lab-albedo', false], ['lab-front', true], ['lab-turn', true],
    ['lake-surface', true], ['orbit-inside', true],
  ]) {
    const { dom, context, errors } = mount(view, enabled);
    try {
      assert.equal(context.panel, null);
      assert.equal(context.precisionQAMaterialDebug, undefined);
      assert.equal(dom.window.document.querySelector('#precisionQaMaterialDebug'), null);
      assert.equal(errors.length, 0);
    } finally { dom.window.close(); }
  }
});

test('switcher state is wired into guarded raster lighting and QA setup', () => {
  assert.match(app, /if \(precisionQA && precisionQAMaterialDebug !== undefined\) lighting\.materialDebug = precisionQAMaterialDebug/);
  assert.match(app, /setupPrecisionQAMaterialDebugSwitcher\(\);\s*\}/);
  assert.match(app, /\['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(location\.hostname\)/);
  const context = {};
  vm.runInNewContext(functions, context);
  assert.equal(context.resolvePrecisionQAMaterialDebug('lab-front'), false);
  for (let index = 0; index < views.length; index++) {
    assert.equal(context.resolvePrecisionQAMaterialDebug(views[index]), modes[index][1]);
  }
});
