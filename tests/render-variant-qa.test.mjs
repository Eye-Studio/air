import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture(prepare, setEnabled = () => {}) {
  const nodes = [], lifetime = new AbortController();
  class Element extends EventTarget {
    constructor(tag) { super(); this.tag = tag; this.style = {}; this.dataset = {}; this.children = []; }
    append(...children) { this.children.push(...children); }
    remove() { this.removed = true; }
  }
  const window = {}, document = { body: new Element('body'), createElement(tag) { const value = new Element(tag); nodes.push(value); return value; } };
  vm.runInNewContext(readFileSync(new URL('../env/browser/render-variant-qa.js', import.meta.url), 'utf8'), { window, document, AbortController });
  const api = window.EngineRenderVariantQA.create({ signal: lifetime.signal, name: 'Field', prepare, setEnabled });
  return { api, lifetime, nodes, panel: nodes.find(n => n.tag === 'fieldset'), button: nodes.find(n => n.tag === 'button'),
    toggle: nodes.find(n => n.tag === 'input'), status: nodes.find(n => n.tag === 'div') };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('explicit preparation, visible state and failed toggle do not lie about selection', async () => {
  let calls = 0, fail = true; const selected = [];
  const f = fixture(async () => { calls++; }, value => { if (fail) throw Error('not ready'); selected.push(value); });
  assert.equal(f.toggle.disabled, true); f.button.dispatchEvent(new Event('click')); f.button.dispatchEvent(new Event('click'));
  await flush(); assert.equal(calls, 1); assert.equal(f.toggle.disabled, false); assert.match(f.status.textContent, /baseline active/);
  f.toggle.checked = true; f.toggle.dispatchEvent(new Event('change')); assert.equal(f.toggle.checked, false);
  fail = false; f.toggle.checked = true; f.toggle.dispatchEvent(new Event('change'));
  assert.equal(f.panel.dataset.mode, 'candidate'); assert.deepEqual(selected, [true]);
  f.lifetime.abort(); assert.equal(f.panel.removed, true);
  f.toggle.dispatchEvent(new Event('change')); assert.deepEqual(selected, [true]);
});

test('late preparation and explicit disposal retire every handler', async () => {
  let finish, calls = 0; const f = fixture(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
  f.button.dispatchEvent(new Event('click')); f.api.dispose(); finish(); await flush();
  assert.equal(f.toggle.disabled, true); assert.equal(f.panel.removed, true);
  f.button.dispatchEvent(new Event('click')); assert.equal(calls, 1);
  f.api.dispose(); f.lifetime.abort();
});
