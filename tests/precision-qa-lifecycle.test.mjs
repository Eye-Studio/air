import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const ownership = app.slice(app.indexOf('function appendPrecisionQANodes('),
  app.indexOf('function setupPrecisionQA()'));
// Exercise the actual UI setup without booting physics, scene assets or a GPU.
const ui = app.slice(app.indexOf("  const label = document.createElement('a');",
  app.indexOf('function setupPrecisionQA()')), app.indexOf('async function createRocketMission()'));

test('precision QA UI belongs to one scene across three entries and retirement', () => {
  assert.match(app, /sceneClosed = true;[\s\S]*?sceneLifetime\.abort\(\)/);
  for (const view of ['planet-shadows', 'lab-turn', 'lab-albedo', 'lake-surface']) {
    const dom = new JSDOM('<body><div id="unrelated">keep</div></body>');
    const { document } = dom.window;
    for (let entry = 0; entry < 3; entry++) {
      const lifetime = new AbortController();
      const context = vm.createContext({ document, sceneLifetime: lifetime,
        precisionQA: true, precisionQAView: view, forcePrimaryTransmission: false,
        precisionQATurnTarget: 1, precisionQATurnAge: 0, waterDiagnosticMode: 0 });
      vm.runInContext(`${ownership}\nfunction setupUI() {\n${ui}\nsetupUI();`, context);
      assert.equal(document.querySelectorAll('a').length, 1, `${view}: entry ${entry}`);
      assert.equal(document.querySelectorAll('#precisionQaMetrics').length, 1);
      assert.equal(document.getElementById('precisionQaMetrics').textContent,
        'Warming up frame-time sample...');
      const label = document.querySelector('a');
      assert.equal(label.getAttribute('href'), '/');
      if (view.startsWith('lab-')) assert.match(label.textContent, /scene seed 0x414952/);
      if (view === 'lab-turn') {
        document.querySelector('button').click();
        assert.equal(context.precisionQATurnTarget, -1);
        assert.ok(document.getElementById('precisionQaTurn'));
      }
      if (view === 'lab-albedo') assert.ok(document.getElementById('precisionQaMaterialDebug'));
      if (view === 'lake-surface') assert.ok(document.getElementById('waterTransportDiagnostics'));
      document.getElementById('precisionQaMetrics').textContent = 'sample complete';
      lifetime.abort();
      lifetime.abort();
      assert.equal(document.body.children.length, 1, `${view}: retired UI remains`);
      assert.equal(document.body.firstElementChild.id, 'unrelated');
      vm.runInContext('setupUI()', context);
      assert.equal(document.body.children.length, 1, 'retired owner cannot append UI');
    }
    dom.window.close();
  }
});
