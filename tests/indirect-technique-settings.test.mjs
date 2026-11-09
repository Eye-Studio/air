import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const statusKeys = [
  'Indirect lighting: standard.',
  'Indirect lighting: preparing shaders.',
  'Indirect lighting: experimental active.',
  'Indirect lighting: experimental active; error.',
  'Indirect lighting: waiting for path tracing.',
  'Indirect lighting: unsupported view; using standard.',
  'Indirect lighting: preparation failed; using standard.',
  'Indirect lighting: prepared; waiting for a real frame.',
];
const hint = 'Experimental spatial GI applies only in Path tracing to eligible clear, dry Earth views. Other views use the standard method. The current scene continues during preparation.';

test('actual status updater distinguishes standard, active, pending and failures without concealing an active error',()=>{
  const update=source('env/browser/app.js').match(/function updateIndirectTechniqueStatus\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(update);
  const element={textContent:'',title:''};let status=null;
  const context=vm.createContext({indirectTechniqueStatus:element,indirectTechniqueSelect:{value:'exact'},renderSolverMode:1,
    rhi:{getIndirectTechniqueStatus:()=>status},window:{EngineSettingsLocale:{translate:key=>key,getLanguage:()=> 'en'}}});
  vm.runInContext(update,context);
  const run=()=>vm.runInContext('updateIndirectTechniqueStatus()',context);
  run();assert.equal(element.textContent,'Indirect lighting: standard.');
  context.indirectTechniqueSelect.value='reconstructed';context.renderSolverMode=0;run();
  assert.equal(element.textContent,'Indirect lighting: waiting for path tracing.');
  context.renderSolverMode=1;status={state:'preparing'};run();assert.equal(element.textContent,'Indirect lighting: preparing shaders.');
  status={state:'active',active:true};run();assert.equal(element.textContent,'Indirect lighting: experimental active.');
  status={state:'error',active:true,error:'publication failed'};run();assert.equal(element.textContent,'Indirect lighting: experimental active; error.');
  assert.equal(element.title,'publication failed');
  status={state:'error',active:false,error:'prepare failed'};run();assert.equal(element.textContent,'Indirect lighting: preparation failed; using standard.');
  status={state:'prepared',prepared:true,eligible:true};run();assert.equal(element.textContent,'Indirect lighting: prepared; waiting for a real frame.');
  status={state:'prepared',prepared:true,eligible:false};run();assert.equal(element.textContent,'Indirect lighting: unsupported view; using standard.');
  assert.equal(element.title,'');
});

function controls(t, saved) {
  const dom = new JSDOM(source('index.html'), { url: 'https://localhost/ground/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  window.localStorage.setItem('air-landing-lang', 'en');
  if (saved !== undefined) window.localStorage.setItem('groundSettings', JSON.stringify(saved));
  window.EngineWaterGpuPacket = { DEFAULT_STORM: 0, DEFAULT_WIND_SPEED: 2 };
  for (const path of [
    'engine/settings-registry.js', 'engine/water/weather-controls.js',
    'engine/settings-locale.js', 'engine/settings-ui.js', 'env/browser/scene-menu.js',
  ]) window.eval(source(path));
  return {
    window, doc: window.document,
    ui: window.EngineSettingsUI.createSettingsUI(),
    registry: window.EngineSettingsRegistry,
  };
}

test('indirect control preserves defaults and exposes accessible UI refs', t => {
  const { doc, ui, registry } = controls(t);
  const select = doc.getElementById('indirectTechnique');
  const status = doc.getElementById('indirectTechniqueStatus');
  assert.equal(select.value, 'exact');
  assert.deepEqual([...select.options].map(option => option.value), ['exact', 'reconstructed']);
  assert.equal(select.options[0].defaultSelected, true);
  assert.equal(doc.getElementById('renderSolver').value, 'ray');
  assert.equal(select.closest('fieldset'), doc.getElementById('renderSolver').closest('fieldset'));
  assert.equal(select.getAttribute('aria-describedby'), 'indirectTechniqueHint indirectTechniqueStatus');
  assert.equal(status.getAttribute('role'), 'status');
  assert.equal(status.getAttribute('aria-live'), 'polite');
  assert.equal(status.textContent, statusKeys[0]);
  assert.equal(doc.getElementById('indirectTechniqueHint').textContent, hint);
  assert.equal(ui.elements.indirectTechniqueSelect, select);
  assert.equal(ui.elements.indirectTechniqueStatus, status);
  assert.equal(registry.readInitialState({}).indirectTechnique, 'exact');
});

test('registry accepts only reconstructed and binds changes to typed state', t => {
  const { window, doc, registry } = controls(t);
  const binding = registry.SETTING_BINDINGS.find(entry => entry.id === 'indirectTechnique');
  assert.equal(binding.field, 'indirectTechnique');
  assert.equal(binding.parse({ value: 'reconstructed' }), 'reconstructed');
  for (const value of ['exact', '', 'bad', 'RECONSTRUCTED', undefined, null]) {
    assert.equal(binding.parse({ value }), 'exact');
  }
  const state = registry.readInitialState({});
  const changes = [];
  registry.bindSettingsToState(state, {}, (...args) => changes.push(args));
  const select = doc.getElementById('indirectTechnique');
  select.value = 'reconstructed';
  select.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(state.indirectTechnique, 'reconstructed');
  assert.deepEqual(changes[0], ['indirectTechnique', 'reconstructed', select]);
  select.value = 'exact';
  select.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(state.indirectTechnique, 'exact');
});

test('existing menu persistence saves and restores selection without GPU startup', t => {
  const first = controls(t);
  const select = first.doc.getElementById('indirectTechnique');
  select.value = 'reconstructed';
  select.dispatchEvent(new first.window.Event('change', { bubbles: true }));
  const saved = JSON.parse(first.window.localStorage.getItem('groundSettings'));
  assert.equal(saved.indirectTechnique, 'reconstructed');
  const restored = controls(t, saved);
  assert.equal(restored.doc.getElementById('indirectTechnique').value, 'reconstructed');
  assert.equal(restored.registry.readInitialState({}).indirectTechnique, 'reconstructed');
  assert.equal(restored.doc.getElementById('indirectTechniqueStatus').textContent, statusKeys[0]);
  assert.equal(restored.doc.getElementById('renderSolver').value, 'ray');
  assert.equal(restored.window.RHI, undefined);
  for (const value of ['bad', '', null, 1]) {
    const invalid = controls(t, { indirectTechnique: value });
    assert.equal(invalid.registry.readInitialState({}).indirectTechnique, 'exact');
  }
});

test('catalog translates control, hint and every lifecycle status to Russian', () => {
  const context = { window: {}, localStorage: { getItem: () => 'ru' } };
  vm.runInNewContext(source('engine/settings-locale.js'), context);
  const api = context.window.EngineSettingsLocale;
  for (const key of ['Indirect lighting', 'Standard (default)', 'Spatial GI (experimental)', hint, ...statusKeys]) {
    assert.equal(api.translate(key, 'en'), key);
    assert.notEqual(api.translate(key, 'ru'), key);
    assert.match(api.translate(key, 'ru'), /[А-Яа-я]/);
  }
  assert.equal(api.translate(statusKeys[0], 'ru'), 'Непрямое освещение: стандартное.');
});

test('language changes translate authored controls without changing selection', t => {
  const { window, doc } = controls(t, { indirectTechnique: 'reconstructed' });
  const language = doc.getElementById('settingsLanguage');
  const select = doc.getElementById('indirectTechnique');
  language.value = 'ru';
  language.dispatchEvent(new window.Event('change'));
  assert.equal(select.value, 'reconstructed');
  assert.equal(select.options[0].textContent, 'Стандартное (по умолчанию)');
  assert.equal(select.options[1].textContent, 'Пространственное GI (экспериментально)');
  assert.equal(doc.getElementById('indirectTechniqueStatus').textContent, 'Непрямое освещение: стандартное.');
  language.value = 'en';
  language.dispatchEvent(new window.Event('change'));
  assert.equal(select.options[1].textContent, 'Spatial GI (experimental)');
  assert.equal(doc.getElementById('indirectTechniqueStatus').textContent, statusKeys[0]);
});
