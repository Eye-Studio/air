import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function locale(storage = 'ru') {
  const context = { window: {}, localStorage: { getItem: () => storage } };
  vm.runInNewContext(read('../engine/settings-locale.js'), context);
  return context.window.EngineSettingsLocale;
}

test('all authored settings text has Russian and English localization', () => {
  const api = locale();
  const html = read('../index.html');
  const panel = html.slice(html.indexOf('<div id="controls"'), html.indexOf('  <script'));
  const texts = [...panel.matchAll(/>([^<>]+)</g)].map(match => match[1].replace(/\s+/g, ' ').trim()).filter(Boolean);
  const untranslated = texts.filter(text => !/^[\d.]+$/.test(text) && !['WebGPU', 'starting...', 'off'].includes(text)
    && api.translate(text, 'ru') === text && api.translate(text, 'en') === text);
  assert.deepEqual(untranslated, []);
  assert.equal(api.translate('  Shadow Method\n', 'ru'), 'Метод расчёта теней');
  assert.equal(api.translate('Фокусное расстояние (FOV)', 'en'), 'Field of view');
});

test('language preference is shared with landing and safely falls back', () => {
  assert.equal(locale('en').getLanguage(), 'en');
  assert.equal(locale('de').getLanguage(), 'ru');
  const context = { window: {}, localStorage: { getItem: () => { throw new Error('denied'); } } };
  vm.runInNewContext(read('../engine/settings-locale.js'), context);
  assert.equal(context.window.EngineSettingsLocale.getLanguage(), 'ru');
});
