import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('./specular-traversal-runtime.html', import.meta.url), 'utf8');
const source = html.slice(html.indexOf('function install('), html.indexOf('\nconst response'));

function fixture() {
  let onReady, factoryOptions, disposed = false, captures = 0;
  const nodes = [], errors = [], texture = {};
  const owner = { state: { targetWidth: 2, targetHeight: 1 },
    getFxTempReadbackTexture: () => ({ texture, width: 2, height: 1, generation: 1, format: 'rgba16float' }),
    dispatchProRender() {}, dispose() { disposed = true; } };
  const location = { href: 'https://localhost:4173/ground/specular-traversal-runtime.html?scene=earth' };
  const context = vm.createContext({ window: { EngineGlassTransportBuilder: { functionRange: () => {} } },
    URL, location, history: { replaceState: (_a, _b, value) => { location.href = value; } }, AbortController,
    console: { error: error => errors.push(error.message) }, document: {
      addEventListener: (_type, callback) => { onReady = callback; },
      body: { append() {} }, createElement(tag) {
        const node = { tag, style: {}, textContent: '', events: {}, disabled: false,
          append() {}, addEventListener(type, callback) { this.events[type] = callback; } };
        nodes.push(node); return node;
      } } });
  const api = { targetFactory: { createWebGPUFrameTargets(options) { factoryOptions = options; return owner; } },
    instrumentSpecularTraversalGraph: graph => ({ ...graph, instrumented: true }),
    async readFxDiagnostics(options) { captures++; options.getTarget(); return { data: new Uint16Array(128),
      width: 2, height: 1, generation: 1, bytesPerRow: 256 }; },
    summarizeSpecularTraversal: () => ({ eligible: 1, steps: 8 }),
    summarizeSpecularSpatialTraversal: () => ({ scope: 'logical model', models: {} }) };
  vm.runInContext(source + '\nthis.install = install;', context); context.install(api);
  context.window.EngineWebGPUFrameTargets = { createWebGPUFrameTargets: () => assert.fail('old factory used') };
  const targets = context.window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device: {} }); onReady();
  return { context, api, targets, owner, errors, location,
    button: nodes.find(n => n.tag === 'button'), report: nodes.find(n => n.tag === 'pre'),
    get factoryOptions() { return factoryOptions; }, get captures() { return captures; }, get disposed() { return disposed; },
    frame(passes = ['specular'], options = {}) { targets.dispatchProRender({}, { getDispatchPlan: () => ({ passes }) }, {}, {}, options); } };
}

test('explicit frame owner enables getter only for QA and captures after a complete mono frame', async () => {
  const f = fixture(); assert.equal(f.factoryOptions.fxTempReadback, true);
  await f.button.events.click(); assert.match(f.report.textContent, /not ready/); assert.equal(f.captures, 0);
  f.frame(); await f.button.events.click();
  assert.equal(JSON.parse(f.report.textContent).stats.steps, 8); assert.equal(f.captures, 1);
  assert.equal(JSON.parse(f.report.textContent).spatial.scope, 'logical model');
  assert.equal(f.button.disabled, false);
  f.targets.dispose(); assert.equal(f.disposed, true);
  await f.button.events.click(); assert.match(f.report.textContent, /not ready/);
});

test('partial/stereo, non-specular, glossy and indirect targets do not masquerade as counters', async () => {
  for (const [passes, options] of [[[], {}], [['specular'], { viewWidth: 1 }],
    [['specular'], { viewOffsetX: 1 }], [['specular', 'glossyCopy'], {}], [['specular', 'indirectCopy'], {}]]) {
    const f = fixture(); f.frame(passes, options); await f.button.events.click();
    assert.equal(f.captures, 0); assert.match(f.report.textContent, /not ready/);
  }
});

test('output-only replay preserves readiness while zero/omitted counters fail explicitly', async () => {
  const f = fixture(); f.frame(); f.frame([], { outputOnly: true });
  f.api.summarizeSpecularTraversal = () => ({ eligible: 2, steps: 0 });
  await f.button.events.click(); assert.match(f.report.textContent, /No executed traversals/);
  assert.equal(f.button.disabled, false);
});

test('actual host wrapper preserves receiver, arguments and fixed QA selection', () => {
  const f = fixture(), arg = {}, host = { start(value) {
    assert.equal(this, host); assert.equal(value, arg);
    assert.equal(new URL(f.location.href).searchParams.get('qa'), 'planet-shadows'); return 4;
  } };
  f.context.window.EngineBrowserSceneHost = host;
  assert.equal(f.context.window.EngineBrowserSceneHost.start(arg), 4);
  assert.ok(html.includes("/^\\/ground\\//.test(location.pathname)"));
  assert.ok(html.includes("query.has('gpuBurst')"));
});
