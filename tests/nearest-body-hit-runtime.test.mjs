import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('./nearest-body-hit-runtime.html', import.meta.url), 'utf8');
const start = html.indexOf('function install('), end = html.indexOf('\nconst response', start);
assert.ok(start > 0 && end > start);
const installSource = html.slice(start, end);

function fixture(arm) {
  let inMenu = false, onReady, onMutation, transforms = 0;
  const elements = [];
  function element(tag) {
    const node = { tag, textContent: '', disabled: false, style: {}, children: [], events: {},
      append(...children) { this.children.push(...children); },
      addEventListener(type, listener) { this.events[type] = listener; } };
    elements.push(node); return node;
  }
  const body = element('body'); body.classList = { contains: name => name === 'menu-mode' && inMenu };
  const context = vm.createContext({ window: { EngineGlassTransportBuilder: { functionRange: () => {} } },
    document: { body, createElement: element, addEventListener: (type, callback) => {
      assert.equal(type, 'DOMContentLoaded'); onReady = callback;
    } }, MutationObserver: class { constructor(callback) { onMutation = callback; } observe() {} } });
  vm.runInContext(installSource + '\nthis.install = install;', context);
  const graph = { files: { 'specular-expand.wgsl': 'original', 'other.wgsl': 'unchanged' }, manifest: {} };
  const original = { buildSpecularTransportWGSL: () => graph, untouched: 3 };
  const transform = input => { transforms++; return { ...input, files: { ...input.files, 'specular-expand.wgsl': 'candidate' } }; };
  context.install(arm, transform); context.window.EngineRayPassManifest = original; onReady();
  const params = { worldGeometry: true, globalRelief: true, primaryWater: false };
  return { graph, original, elements,
    build: p => context.window.EngineRayPassManifest.buildSpecularTransportWGSL(null, p || params),
    menu: value => { inMenu = value; onMutation(); },
    button: arm => elements.find(node => node.textContent === `Next scene: ${arm}`),
    get transforms() { return transforms; },
  };
}

test('reference returns original graph, and active scenes reject arm changes', () => {
  const f = fixture('reference');
  assert.equal(f.build(), f.graph); assert.equal(f.transforms, 0);
  const button = f.button('bounded'); assert.equal(button.disabled, true);
  button.events.click(); assert.equal(f.build(), f.graph); assert.equal(f.transforms, 0);
});

test('menu switches only future factories and can restore the cached reference graph', () => {
  const f = fixture('reference');
  f.menu(true); assert.equal(f.button('bounded').disabled, false);
  f.button('bounded').events.click(); f.menu(false);
  const candidate = f.build();
  assert.equal(candidate.files['specular-expand.wgsl'], 'candidate');
  assert.equal(candidate.files['other.wgsl'], f.graph.files['other.wgsl']);
  assert.equal(f.graph.files['specular-expand.wgsl'], 'original');
  f.menu(true); f.button('reference').events.click(); f.menu(false);
  assert.equal(f.build(), f.graph); assert.equal(f.transforms, 1);
});

test('candidate refuses a mismatched scene domain and keeps ordinary manifest methods', () => {
  const f = fixture('bounded');
  for (const p of [{}, { worldGeometry: true, globalRelief: false, primaryWater: false },
    { worldGeometry: true, globalRelief: true, primaryWater: true }]) assert.throws(() => f.build(p), /dry global-relief/);
  assert.equal(f.original.untouched, 3); assert.equal(f.transforms, 0);
});

test('overlay remains loopback-only, fixed-scene and explicitly manual', () => {
  assert.match(html, /\['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(location\.hostname\)/);
  assert.match(html, /query\.get\('qa'\) !== 'planet-shadows'/);
  assert.match(html, /query\.get\('gpuBurstStart'\) !== 'manual'/);
});
