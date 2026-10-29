import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
function host() {
  const window = {};
  vm.runInNewContext(source('env/browser/web-host.js'), { window, document: {} });
  return window.EngineBrowserHost;
}
function fixture() {
  const select = new EventTarget(); select.value = 'running';
  const wrap = { classList: { toggle() {} } };
  return { select, elements: { characterAnimWrap: wrap, characterAnimSelect: select } };
}

test('animation selection has one live scene owner and none after abort', () => {
  const api = host(), { select, elements } = fixture(), changes = [];
  const life = new AbortController();
  const playerCtrl = { characterLayer: { setPreviewAnimation: value => changes.push(value) } };
  api.bindCharacterAnimUI({ elements, playerCtrl, getThirdPerson: () => true, signal: life.signal });
  select.dispatchEvent(new Event('change'));
  assert.deepEqual(changes, ['running']);
  life.abort(); select.value = 'falling'; select.dispatchEvent(new Event('change'));
  assert.deepEqual(changes, ['running']);
});

test('retired scene cannot receive a replacement scene selection', () => {
  const api = host(), { select, elements } = fixture(), changes = [];
  const old = new AbortController(), next = new AbortController();
  for (const [id, life] of [['old', old], ['next', next]]) {
    api.bindCharacterAnimUI({ elements,
      playerCtrl: { characterLayer: { setPreviewAnimation: value => changes.push([id,value]) } },
      getThirdPerson: () => true, signal: life.signal });
    if (id === 'old') old.abort();
  }
  select.value = ''; select.dispatchEvent(new Event('change'));
  assert.deepEqual(changes, [['next', null]]);
  next.abort(); select.dispatchEvent(new Event('change'));
  assert.deepEqual(changes, [['next', null]]);
});

test('actual app supplies scene lifetime and no longer double-binds animation selection', () => {
  const app = source('env/browser/app.js');
  const start = app.indexOf('characterAnimUI = window.EngineBrowserHost.bindCharacterAnimUI(');
  assert.ok(start >= 0);
  const block = app.slice(start, app.indexOf('});', start) + 3);
  assert.match(block, /signal: sceneLifetime.signal/);
  assert.doesNotMatch(app, /listenScene\(characterAnimSelect,\s*'change'/);
});
