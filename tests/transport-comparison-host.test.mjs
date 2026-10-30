import test from 'node:test';
import assert from 'node:assert/strict';
import { installTransportComparison } from '../tools/candidates/transport-comparison-host.mjs';

function fixture(transform) {
  let menu = false, ready, update;
  const nodes = [], location = { hostname: 'localhost', pathname: '/ground/test.html', href: 'https://localhost/ground/test.html' };
  const window = { EngineGlassTransportBuilder: { functionRange() {} } };
  const document = { body: { classList: { contains: () => menu }, append() {} },
    addEventListener: (_type, callback) => { ready = callback; },
    createElement: tag => { const node = { tag, style: {}, textContent: '', events: {}, append() {},
      addEventListener(type, callback) { this.events[type] = callback; } }; nodes.push(node); return node; } };
  const ports = { window, document, location, history: { replaceState: (_a, _b, href) => { location.href = href; } },
    MutationObserver: class { constructor(callback) { update = callback; } observe() {} },
    transform: transform || (graph => ({ ...graph, files: { ...graph.files, 'specular-expand.wgsl': 'new' } })) };
  const graph = { manifest: {}, files: { 'specular-expand.wgsl': 'old', 'other.wgsl': 'same' } };
  installTransportComparison(ports);
  window.EngineRayPassManifest = { buildSpecularTransportWGSL: () => graph }; ready();
  return { ports, window, graph, location,
    menu: value => { menu = value; update(); },
    choose: arm => nodes.find(n => n.textContent === `Next scene: ${arm}`).events.click(),
    build: () => window.EngineRayPassManifest.buildSpecularTransportWGSL({}, {}),
    status: () => nodes.find(n => n.id === 'transportComparisonArm').textContent };
}

test('active scene cannot switch; displayed assembled arm follows actual factory invocation', () => {
  const f = fixture(); assert.equal(f.build(), f.graph);
  f.choose('candidate'); assert.equal(f.build(), f.graph);
  f.menu(true); f.choose('candidate');
  assert.match(f.status(), /selected=candidate; last-assembled=reference/);
  f.menu(false); assert.equal(f.build().files['specular-expand.wgsl'], 'new');
  assert.match(f.status(), /last-assembled=candidate/);
  f.menu(true); f.choose('reference'); f.menu(false); assert.equal(f.build(), f.graph);
});

test('unexpected module changes, ABI mutation and no-op candidates fail closed', () => {
  for (const transform of [g => ({ ...g, manifest: {} }),
    g => ({ ...g, files: { ...g.files, 'other.wgsl': 'bad' } }), g => g]) {
    const f = fixture(transform); f.menu(true); f.choose('candidate'); assert.throws(f.build, /ABI|Unexpected|did not change/);
  }
});

test('real host receiver/arguments survive and fixed QA is restored before scene factory', () => {
  const f = fixture(), argument = {}, actual = { start(arg) {
    assert.equal(this, actual); assert.equal(arg, argument);
    assert.equal(new URL(f.location.href).searchParams.get('qa'), 'planet-shadows'); return 3;
  } };
  f.window.EngineBrowserSceneHost = actual;
  assert.equal(f.window.EngineBrowserSceneHost.start(argument), 3);
});

test('comparison cannot install on the old reload-fallback route or a public host', () => {
  const f = fixture();
  for (const location of [{ ...f.location, pathname: '/tests/a.html' }, { ...f.location, hostname: 'example.com' }])
    assert.throws(() => installTransportComparison({ ...f.ports, location }), /Local ground/);
});
