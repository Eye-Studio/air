import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function loadRegistry() {
  const context = {
    window: {},
    document: { getElementById: () => null },
  };
  vm.runInNewContext(read('../engine/settings-registry.js'), context);
  return context.window.EngineSettingsRegistry;
}

function loadLocale(storage = 'ru') {
  const context = { window: {}, localStorage: { getItem: () => storage } };
  vm.runInNewContext(read('../engine/settings-locale.js'), context);
  return context.window.EngineSettingsLocale;
}

function loadControlsDom() {
  const dom = new JSDOM(source('index.html'), { url: 'https://localhost/ground/', runScripts: 'outside-only' });
  const { window } = dom;
  window.sessionStorage.setItem('glActiveScene', 'lab-room');
  window.EngineWaterGpuPacket = { DEFAULT_STORM: 0, DEFAULT_WIND_SPEED: 2 };
  for (const path of [
    'engine/settings-registry.js',
    'engine/water/weather-controls.js',
    'engine/settings-locale.js',
    'engine/settings-ui.js',
  ]) window.eval(source(path));
  return { dom, window, doc: window.document, ui: window.EngineSettingsUI.createSettingsUI() };
}

test('registry parses characterShadowBackend as gpu only for value gpu', () => {
  const registry = loadRegistry();
  const binding = registry.SETTING_BINDINGS.find((entry) => entry.id === 'characterShadowBackend');
  assert.ok(binding);
  assert.equal(binding.field, 'characterShadowBackend');
  assert.equal(binding.parse({ value: 'gpu' }), 'gpu');
  assert.equal(binding.parse({ value: 'cpu' }), 'cpu');
  assert.equal(binding.parse({ value: 'bad' }), 'cpu');
  assert.equal(binding.parse({ value: '' }), 'cpu');
  const state = registry.readInitialState({
    characterShadowBackend: { value: 'gpu', type: 'select-one', tagName: 'SELECT' },
  });
  assert.equal(state.characterShadowBackend, 'gpu');
});

test('Shadows select exposes cpu default, gpu option, status and UI handles', () => {
  const { dom, window, doc, ui } = loadControlsDom();
  const select = doc.getElementById('characterShadowBackend');
  const status = doc.getElementById('characterShadowBackendStatus');
  assert.ok(select);
  assert.equal(select.value, 'cpu');
  assert.deepEqual([...select.options].map((option) => option.value), ['cpu', 'gpu']);
  assert.match(source('index.html'), /<option value="cpu" selected>CPU<\/option>/);
  assert.match(source('index.html'), /<option value="gpu">GPU \(experimental\)<\/option>/);
  assert.equal(select.querySelector('option[value="cpu"]').selected, true);
  assert.equal(status.getAttribute('role'), 'status');
  assert.equal(status.getAttribute('aria-live'), 'polite');
  assert.equal(
    status.textContent.trim(),
    'Тени персонажа запускаются со сценой. Выбор применяется при входе в сцену.',
  );
  assert.equal(ui.elements.characterShadowBackendSelect, select);
  assert.equal(ui.elements.characterShadowBackendStatus, status);
  assert.equal(doc.querySelector('script[src="engine/render/character-shadow-backend.js"]')?.defer, true);
  assert.equal(window.EngineCharacterShadowBackend, undefined);
  const language = doc.getElementById('settingsLanguage');
  language.value = 'en';
  language.dispatchEvent(new window.Event('change'));
  assert.equal(status.textContent.trim(), 'Character shadows start with the scene. Selection applies on scene entry.');
  assert.deepEqual([...select.options].map((option) => option.textContent.trim()), [
    'CPU',
    'GPU (experimental)',
  ]);
  dom.window.close();
});

test('catalog covers label, options, hint and dynamic character shadow status keys', () => {
  const api = loadLocale();
  const keys = [
    ['Character shadow updates', 'Обновление теней персонажа'],
    ['CPU', 'На CPU'],
    ['GPU (experimental)', 'GPU (экспериментально)'],
    ['Same full mesh on CPU or GPU. Applies on next scene entry.', 'Тот же полный меш на CPU или GPU. Применяется при следующем входе в сцену.'],
    ['Character shadows start with the scene. Selection applies on scene entry.', 'Тени персонажа запускаются со сценой. Выбор применяется при входе в сцену.'],
    ['Character shadows: CPU. Selection applies on next scene entry.', 'Тени персонажа: CPU. Выбор применяется при следующем входе в сцену.'],
    ['Character shadows: GPU. Selection applies on next scene entry.', 'Тени персонажа: GPU. Выбор применяется при следующем входе в сцену.'],
    ['No character in this scene. No character GPU work is loaded.', 'В этой сцене нет персонажа. Работа GPU для персонажа не загружается.'],
  ];
  for (const [key, ru] of keys) {
    assert.equal(api.translate(key, 'ru'), ru);
    assert.equal(api.translate(key, 'en'), key);
  }
});
