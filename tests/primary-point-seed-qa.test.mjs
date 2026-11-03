import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { attachPrimaryPointSeedQA } from '../env/browser/primary-point-seed-qa.mjs';

test('point QA reflects actual state, bounds polling and retires with the scene', () => {
  const dom = new JSDOM('<body></body>'), doc = dom.window.document;
  const abort = new dom.window.AbortController();
  let time = 0, reads = 0, changes = 0, reject = false;
  const state = { enabled: true, qualifiedPixels: 12 };
  const rhi = { getPrimaryPointSeedStatus() { reads++; return state; },
    setPrimaryPointSeedEnabled(value) { if (reject) throw Error('not idle'); state.enabled = value; } };
  const update = attachPrimaryPointSeedQA({ rhi, signal: abort.signal, document: doc,
    now: () => time, onChange: () => changes++ });
  const input = doc.querySelector('input'), report = doc.querySelector('pre');
  assert.equal(input.checked, true); assert.match(report.textContent, /"qualifiedPixels": 12/);
  for (let i = 0; i < 100; i++) update();
  assert.equal(reads, 1);
  time = 500; state.qualifiedPixels = 32; update();
  assert.equal(reads, 2); assert.match(report.textContent, /"qualifiedPixels": 32/);
  input.click(); assert.equal(input.checked, false); assert.equal(changes, 1);
  const log = console.error; console.error = () => {};
  try { reject = true; input.click(); } finally { console.error = log; }
  assert.equal(input.checked, false); assert.equal(changes, 1);
  abort.abort(); assert.equal(doc.body.children.length, 0);
  const before = reads; time = 1000; update(); input.click();
  assert.equal(reads, before); assert.equal(changes, 1);
  attachPrimaryPointSeedQA({ rhi: null, signal: abort.signal, document: doc })();
  dom.window.close();
});

test('explicit comparison is single-flight and late completion cannot restore closed UI', async () => {
  const dom = new JSDOM('<body></body>'), abort = new dom.window.AbortController();
  let finish, requests = 0;
  const pending = new Promise(resolve => { finish = resolve; });
  attachPrimaryPointSeedQA({ signal: abort.signal, document: dom.window.document,
    rhi: { getPrimaryPointSeedStatus: () => ({ enabled: true }),
      requestPrimaryPointComparison() { requests++; return pending; },
      getPrimaryPointComparisonStatus: () => ({ state: 'requested' }) } });
  const button = dom.window.document.querySelector('button');
  button.click(); button.click();
  assert.equal(requests, 1); assert.equal(button.disabled, true);
  abort.abort(); finish({ metrics: {} });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(dom.window.document.body.children.length, 0);
  assert.equal(button.disabled, true);
  dom.window.close();
});
