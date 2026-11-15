import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function menu(url = 'https://localhost/ground/', scene = 'orbit', saved = {}) {
  const dom = new JSDOM(source('index.html'), { url, runScripts: 'outside-only' });
  const { window } = dom;
  window.sessionStorage.setItem('glActiveScene', scene);
  window.localStorage.setItem('groundSettings', JSON.stringify(saved));
  window.EngineWaterGpuPacket = { DEFAULT_STORM: 0, DEFAULT_WIND_SPEED: 2 };
  for (const path of ['engine/settings-registry.js', 'engine/water/weather-controls.js',
    'engine/settings-locale.js', 'engine/settings-ui.js', 'env/browser/scene-menu.js']) window.eval(source(path));
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  return dom;
}

test('GROUND opens the menu even after another session; explicit scene URLs select only valid scenes', () => {
  for (const [query, expected] of [['', null], ['?scene=earth', 'earth'], ['?scene=glass-liquid', 'glass-liquid'], ['?scene=invalid', null], ['?qa=1', null], ['?scene=orbit&qa=1', 'orbit']]) {
    const dom = menu(`https://localhost/ground/${query}`);
    assert.equal(dom.window.sessionStorage.getItem('glActiveScene'), expected);
    dom.window.close();
  }
  const qa = menu('https://localhost/?qa=orbit-inside');
  assert.equal(qa.window.sessionStorage.getItem('glActiveScene'), 'orbit');
  qa.window.close();
});

test('menu opens real settings and restores bounded controls without starting GPU or duplicating UI', () => {
  const dom = menu(undefined, undefined, { fov: '9999', enableShadows: false, googleMapsApiKey: 'not-restored', shadowMethod: 'bad' });
  const { window } = dom, doc = window.document;
  assert.equal(doc.getElementById('fov').value, doc.getElementById('fov').max);
  assert.equal(doc.getElementById('enableShadows').checked, false);
  assert.equal(doc.getElementById('googleMapsApiKey').value, '');
  assert.notEqual(doc.getElementById('shadowMethod').value, 'bad');
  const count = doc.querySelectorAll('.rangeReadout').length;
  window.EngineSettingsUI.createSettingsUI();
  assert.equal(doc.querySelectorAll('.rangeReadout').length, count);
  doc.getElementById('menuSettingsBtn').click();
  assert.equal(doc.getElementById('controls').classList.contains('hidden'), false);
  const input = doc.getElementById('fov'); input.value = '80';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(JSON.parse(window.localStorage.getItem('groundSettings')).fov, '80');
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Escape' }));
  assert.equal(doc.getElementById('controls').classList.contains('hidden'), true);
  assert.equal(window.EngineRHI, undefined);
  dom.window.close();
});

test('switching language preserves controls and exposes actual enabled states', () => {
  const dom = menu();
  const { window } = dom, doc = window.document;
  const before = [...doc.querySelectorAll('#controls input, #controls select:not(#settingsLanguage)')];
  const values = before.map(input => [input.value, input.checked]);
  const language = doc.getElementById('settingsLanguage');
  const shadow = doc.getElementById('enableShadows');
  assert.equal(shadow.parentElement.querySelector('.settingState').textContent, 'Включено');
  language.value = 'en'; language.dispatchEvent(new window.Event('change'));
  assert.equal(doc.querySelector('#controls h2').textContent, 'Settings');
  assert.equal(doc.querySelector('[data-settings-tab="world"]').textContent, 'World and physics');
  assert.equal(doc.getElementById('waterWindSpeed').parentElement.firstChild.textContent, 'Wind speed');
  assert.equal(doc.getElementById('waterWindSpeed').nextElementSibling.textContent, '2 m/s');
  assert.equal(shadow.parentElement.querySelector('.settingState').textContent, 'On');
  assert.equal(window.localStorage.getItem('air-landing-lang'), 'en');
  assert.deepEqual(before.map(input => [input.value, input.checked]), values);
  shadow.checked = false; shadow.dispatchEvent(new window.Event('input'));
  assert.equal(shadow.parentElement.querySelector('.settingState').textContent, 'Off');
  language.value = 'ru'; language.dispatchEvent(new window.Event('change'));
  assert.equal(doc.querySelector('#controls h2').textContent, 'Настройки');
  assert.equal(shadow.parentElement.querySelector('.settingState').textContent, 'Выключено');
  assert.equal(doc.getElementById('waterWindSpeed').nextElementSibling.textContent, '2 м/с');
  dom.window.close();
});

for (const scene of ['orbit', 'glass-liquid']) test(`${scene} return removes scene URL and requests teardown, not recompilation/reload`, () => {
  const dom = menu(`https://localhost/ground/?scene=${scene}&framePerf=1`);
  let teardown = 0;
  dom.window.addEventListener('air:return-to-menu', () => teardown++);
  dom.window.EngineSceneMenu.returnToMenu();
  assert.equal(dom.window.location.search, '?framePerf=1');
  assert.equal(dom.window.sessionStorage.getItem('glActiveScene'), null);
  assert.equal(teardown, 1);
  assert.equal(dom.window.document.body.classList.contains('menu-mode'), true);
  dom.window.close();
});

test('terrain diagnostic is hidden in menu and restored for the next scene', () => {
  const dom = menu();
  const { window } = dom;
  const style = window.document.createElement('style');
  style.textContent = source('styles.css');
  window.document.head.append(style);
  const hud = window.document.getElementById('terrainDebugHud');
  hud.textContent = 'Terrain DEM: error · Failed to fetch';
  window.EngineSceneMenu.show();
  assert.equal(window.getComputedStyle(hud).visibility, 'hidden');
  window.EngineSceneMenu.hide();
  assert.notEqual(window.getComputedStyle(hud).visibility, 'hidden');
  dom.window.close();
});

test('landing is separate semantic HTML with local asset slots and no renderer imports', () => {
  const dom = new JSDOM(source('website/index.html'), { url: 'https://localhost/' });
  const doc = dom.window.document;
  assert.equal(doc.querySelector('canvas'), null);
  assert.equal(doc.querySelectorAll('a[href="/ground/"]').length, 4);
  assert.equal(doc.querySelectorAll('script').length, 1);
  assert.match(doc.querySelector('script').src, /landing\.mjs$/);
  assert.equal(doc.querySelectorAll('img[src="/assets/ui/ground/optics-study.png"]').length, 2);
  assert.equal(doc.querySelectorAll('img[src="/assets/ui/ground/ground-background.jpg"]').length, 1);
  for (const asset of ['optics-study.png', 'ground-background.jpg', 'inter.ttf', 'oswald.ttf']) {
    assert.ok(statSync(new URL(`../assets/ui/ground/${asset}`, import.meta.url)).size > 1000);
  }
  const js = source('website/landing.mjs');
  assert.doesNotMatch(js, /requestAdapter|requestDevice|createShaderModule|EngineRHI/);
  dom.window.close();
});
