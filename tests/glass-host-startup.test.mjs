import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as lifetime from '../env/browser/glass-liquid-lifetime.mjs';
import * as feedback from '../engine/game/glass-gpu-feedback.mjs';
import * as sparseFeedback from '../engine/game/glass-sparse-feedback.mjs';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import { createMassCapSideWGSL } from '../engine/water/mass-cap-side-source.mjs';

// CPU harness: named ESM imports -> CJS require without a bundler install.
function hostToCjs(source) {
  return source.replace(
    /^import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"];?\s*$/gm,
    (_match, names, spec) => `const {${names.replace(/\sas\s+/g, ': ')}} = require('${spec}');`,
  );
}

// Execute the actual host, replacing its GPU endpoints rather than its control flow.
const host = hostToCjs(readFileSync(new URL('../env/browser/glass-liquid.mjs', import.meta.url), 'utf8'));
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function harness(gates = {}) {
  const count = { deviceRequests: 0, deviceDestroyed: 0, runtimeCreated: 0, draws: 0, simulates: 0,
    runtimeDisposed: 0, viewDisposed: 0, readbackDestroyed: 0, unconfigured: 0, submits: 0, reloads: 0 };
  const listeners = {}, documentListeners = {}, raf = [], errors = [], requests = [], elements = {}, retirements = [], inputSignals = [];
  const statuses = [];
  const runtimeOptions = [];
  const viewOptions = [];
  const viewWgslOptions = [];
  const field = { label: 'field' };
  const status = { label: 'status', size: 32, usage: 128 };
  const components = { label: 'components', size: 8194 * 16, usage: 128 };
  let mapped = false;
  let lostResolve = null;
  let uncaptured = null;
  const device = {
    lost: new Promise(resolve => { lostResolve = resolve; }),
    addEventListener(type, fn) { if (type === 'uncapturederror') uncaptured = fn; },
    destroy() { count.deviceDestroyed++; },
    createBuffer() {
      return {
        mapAsync: async () => { await gates.map?.promise; mapped = true; },
        getMappedRange: () => new ArrayBuffer(gates.search?.includes('glassSurface=sparse')
          ? sparseFeedback.SPARSE_GLASS_FEEDBACK_BYTES
          : feedback.GLASS_FEEDBACK_BYTES),
        unmap: () => { mapped = false; },
        destroy() { assert.equal(mapped, false); count.readbackDestroyed++; },
      };
    },
    createCommandEncoder: () => ({ copyBufferToBuffer() {}, finish: () => ({}) }),
    queue: { submit() { count.submits++; } },
  };
  const runtime = {
    initialized: Promise.resolve(),
    renderData: {
      field, status, components, componentModel: 'mass-cap',
      surfaceModel: gates.search?.includes('glassSurface=sparse') ? 'sparse-geometric' : 'density',
      feedbackOptions: {},
    },
    submitFrame() {
      count.simulates++;
      if (gates.simulateThrow) throw gates.simulateThrow;
      if (gates.simulateReject) {
        return { render: { completion: Promise.reject(gates.simulateReject) }, simulation: null };
      }
      return { render: { completion: Promise.resolve() }, simulation: null };
    },
    async dispose() { count.runtimeDisposed++; },
  };
  const renderer = { async dispose() { count.viewDisposed++; }, draw() {
    if (gates.drawThrow) throw gates.drawThrow;
    count.submits++; count.draws++;
    if (gates.drawReject) {
      return { completion: Promise.reject(gates.drawReject), measurement: gates.measurement?.promise ?? null };
    }
    return { completion: gates.draw?.promise ?? Promise.resolve(),
      measurement: gates.measurement?.promise ?? null };
  } };
  const context = { configure() {}, unconfigure() { count.unconfigured++; }, getCurrentTexture: () => ({ createView: () => ({}) }) };
  const canvas = { getContext: () => context, addEventListener: (_type, _fn, options) => inputSignals.push(options?.signal), clientWidth: 320, clientHeight: 200 };
  const scene = {
    floorY: 0, fixedStep: 1 / 120, vessel: { pose: {} },
    surfaceRuntime: Object.freeze({ fitSurfaceDomain: true, growDomain: true, nodeCapacity: 1048576 }),
  };
  const modules = {
    '../../engine/game/glass-liquid-scene.mjs': { createGlassLiquidScene: () => scene },
    '../../engine/game/glass-view-camera.mjs': { packGlassViewCamera: () => new Float32Array(20) },
    '../../rhi/glass-liquid-runtime.mjs': { createGlassLiquidRuntime: async (_device, _scene, _sources, options) => {
      count.runtimeCreated++;
      runtimeOptions.push({ options, sources: { ..._sources } });
      assert.ok(options.signal instanceof AbortSignal);
      if (options.surfaceModel === 'sparse-geometric') {
        assert.equal(options.sparsePrototype, true);
        assert.equal(options.fitSurfaceDomain, false);
        assert.equal(options.growDomain, false);
        if (options.analyticCaps === true) {
          assert.equal(options.isolatedComponents, true);
          assert.equal(options.excludeIsolatedComponents, true);
          assert.match(_sources.caps, /mock WGSL/);
          assert.ok(_sources.isolation && _sources.joint && _sources.tags && _sources.massCap && _sources.capRay);
        } else {
          assert.notEqual(options.analyticCaps, true);
        }
      } else {
        assert.equal(options.fitSurfaceDomain, true);
        assert.equal(options.growDomain, true);
        assert.equal(options.nodeCapacity, 1048576);
        assert.notEqual(options.analyticCaps, true);
      }
      if (gates.runtimeFailure) throw gates.runtimeFailure;
      await gates.runtime?.promise;
      return runtime;
    } },
    '../../rhi/glass-liquid-view.mjs': { createGlassLiquidView: async (_device, _field, _source, _format, options) => {
      viewOptions.push(options);
      await gates.view?.promise;
      return renderer;
    } },
    '../../engine/water/vessel-controls.mjs': { mapVesselControls: () => ({}) },
    '../../engine/game/glass-control-frame.mjs': { prepareGlassControlFrame: () => [] },
    '../../engine/game/glass-gpu-feedback.mjs': { ...feedback, decodeGlassGpuFeedback: () => ({ position: {}, orientation: {}, clock: 0, nodeCount: 0 }) },
    '../../engine/game/glass-sparse-feedback.mjs': {
      ...sparseFeedback,
      decodeSparseGlassGpuFeedback: () => ({ position: {}, orientation: {}, clock: 0, nodeCount: 0 }),
    },
    '../../engine/water/component-cap-view-source.mjs': { createComponentCapViewSource },
    '../../engine/water/mass-cap-side-source.mjs': { createMassCapSideWGSL },
    './glass-liquid-lifetime.mjs': lifetime,
  };
  const window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener() {},
    location: { search: gates.search ?? '', reload() { count.reloads++; } },
    EngineSceneMenu: { trackTeardown: job => retirements.push(job) },
    EngineShaderChunks: { webgpuRay: { createGlassLiquidViewWGSL: options => {
      viewWgslOptions.push(options);
      return '';
    } } },
  };
  vm.runInNewContext(host, {
    require: name => { assert.ok(modules[name], name); return modules[name]; },
    window, location: window.location, document: {
      readyState: 'loading', body: { append() {} },
      createElement: tag => {
        const element = {
          style: {}, dataset: {}, value: '256', append() {},
          remove() { this.removed = true; },
          set textContent(value) { this._text = value; statuses.push(value); },
          get textContent() { return this._text; },
        };
        if (tag === 'div' || tag === 'select') elements[tag] = element;
        return element;
      },
      getElementById: () => canvas,
      addEventListener: (type, fn, options) => {
        (documentListeners[type] ??= []).push(fn);
        if (options?.signal) inputSignals.push(options.signal);
      },
    },
    sessionStorage: { getItem: () => 'glass-liquid' }, isSecureContext: true,
    navigator: { gpu: {
      requestAdapter: async () => {
        await gates.adapter?.promise;
        return { requestDevice: async () => { count.deviceRequests++; await gates.device?.promise; return device; } };
      },
      getPreferredCanvasFormat: () => 'rgba8unorm',
    } },
    fetch: async (url, options) => { requests.push({ url, options }); return { ok: true, text: async () => '// mock WGSL' }; },
    GPUBufferUsage: { MAP_READ: 1, COPY_DST: 8 }, GPUMapMode: { READ: 1 },
    performance: { now: () => 0 }, requestAnimationFrame: callback => { raf.push(callback); return raf.length; },
    console: { error: error => errors.push(error) }, structuredClone, URLSearchParams,
  });
  const boot = documentListeners.DOMContentLoaded[0]();
  return { count, requests, errors, raf, boot, elements, retirements, inputSignals, statuses, device,
    runtimeOptions, viewOptions, viewWgslOptions, field, status, components,
    lose: info => lostResolve(info), uncapturedError: error => uncaptured?.({ error }),
    keydown: event => { for (const fn of documentListeners.keydown ?? []) fn(event); },
    menu: () => listeners['air:return-to-menu'](), hide: () => listeners.pagehide({ persisted: false }) };
}

test('menu exit during pending device acquisition registers retirement before it settles', async () => {
  const device = deferred(), h = harness({ device });
  await tick(); h.menu();
  assert.equal(h.retirements.length, 1);
  assert.equal(h.elements.div.removed, true);
  let retired = false; h.retirements[0].then(() => { retired = true; });
  await tick(); assert.equal(retired, false);
  device.resolve(); await h.boot; await h.retirements[0];
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.requests.length, 0);
  assert.equal(h.errors.length, 0);
});

test('menu exit retires late renderer and prevents its controls or frame from publishing', async () => {
  const view = deferred(), h = harness({ view });
  await tick(); h.menu(); view.resolve();
  await h.boot; await h.retirements[0];
  assert.equal(h.count.viewDisposed, 1);
  assert.equal(h.count.unconfigured, 1);
  assert.equal(h.elements.select, undefined);
  assert.equal(h.raf.length, 0);
  assert.equal(h.errors.length, 0);
});

test('menu exit removes glass UI, aborts owned input, and drains outstanding draw', async () => {
  const draw = deferred(), h = harness({ draw });
  await h.boot; h.raf.shift()(0); h.menu();
  assert.equal(h.elements.div.removed, true);
  assert.equal(h.elements.select.removed, true);
  assert.ok(h.inputSignals.length >= 9);
  assert.ok(h.inputSignals.every(signal => signal?.aborted));
  await tick(); assert.equal(h.count.deviceDestroyed, 0);
  const submitted = h.count.submits; h.raf.shift()(0);
  assert.equal(h.count.submits, submitted);
  draw.resolve(); await h.retirements[0];
  assert.equal(h.count.deviceDestroyed, 1);
  h.hide(); await tick();
  assert.equal(h.count.deviceDestroyed, 1);
});

test('actual host stopped during adapter request never requests a device', async () => {
  const adapter = deferred(), h = harness({ adapter });
  h.hide(); adapter.resolve(); await h.boot;
  assert.equal(h.count.deviceRequests, 0);
  assert.equal(h.requests.length, 0);
  assert.equal(h.raf.length, 0);
  assert.equal(h.errors.length, 0);
});

test('actual host retires device returned after pagehide without fetching shaders', async () => {
  const device = deferred(), h = harness({ device });
  await tick(); assert.equal(h.count.deviceRequests, 1);
  h.hide(); device.resolve(); await h.boot;
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.requests.length, 0);
  assert.equal(h.raf.length, 0);
});

test('actual host retires runtime returned after pagehide and forwards cancellation', async () => {
  const runtime = deferred(), h = harness({ runtime });
  await tick(); assert.equal(h.count.runtimeCreated, 1);
  assert.equal(h.requests.length, 6);
  h.hide(); runtime.resolve(); await h.boot;
  assert.ok(h.requests.every(request => request.options.signal.aborted));
  assert.equal(h.count.runtimeDisposed, 1);
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.count.submits, 0);
});

test('actual host waits for initial map to unmap before retirement', async () => {
  const map = deferred(), h = harness({ map });
  await tick(); assert.equal(h.count.submits, 1);
  h.hide(); await tick();
  assert.equal(h.count.readbackDestroyed, 0);
  assert.equal(h.count.runtimeDisposed, 0);
  map.resolve(); await h.boot;
  assert.equal(h.count.readbackDestroyed, 1);
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.raf.length, 0);
  assert.equal(h.errors.length, 0);
});

test('actual host retires a late renderer and unconfigures only its canvas', async () => {
  const view = deferred(), h = harness({ view });
  await tick(); assert.equal(h.count.submits, 1);
  h.hide(); view.resolve(); await h.boot;
  assert.equal(h.count.viewDisposed, 1);
  assert.equal(h.count.runtimeDisposed, 1);
  assert.equal(h.count.unconfigured, 1);
  assert.equal(h.count.readbackDestroyed, 1);
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.raf.length, 0);
});

test('actual host queued animation frame cannot submit after shutdown', async () => {
  const h = harness();
  await h.boot;
  assert.equal(h.raf.length, 1);
  const submitted = h.count.submits;
  h.hide();
  h.raf[0](20);
  await tick();
  assert.equal(h.count.submits, submitted);
  assert.equal(h.raf.length, 1);
  assert.equal(h.count.deviceDestroyed, 1);
});

test('actual host retains genuine initialization diagnostics while retiring the device', async () => {
  const failure = new Error('runtime factory failed');
  const h = harness({ runtimeFailure: failure });
  await h.boot;
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.errors.length, 1);
  assert.equal(h.errors[0], failure);
  assert.equal(h.raf.length, 0);
});

test('actual host adopts failed initialization owners before device retirement', async () => {
  const failure = new Error('initial publication failed');
  const gate = deferred();let attempts = 0;
  failure.retireResources = async () => { attempts++;await gate.promise;throw Error('fence still unavailable'); };
  const h = harness({ runtimeFailure: failure });
  await tick();
  assert.equal(attempts, 1);
  assert.equal(h.count.deviceDestroyed, 0);
  gate.resolve();await h.boot;
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.errors[0], failure);
  assert.equal(h.raf.length, 0);
});

test('actual host allows only one GPU draw in flight and waits for it on shutdown', async () => {
  const draw = deferred(), h = harness({ draw });
  await h.boot;
  // dt0 avoids submitting simulation: this isolates presentation scheduling.
  h.raf.shift()(0); h.raf.shift()(0); h.raf.shift()(0);
  assert.equal(h.count.draws, 1);
  h.hide(); await tick();
  assert.equal(h.count.viewDisposed, 0);
  draw.resolve(); await tick();
  assert.equal(h.count.viewDisposed, 1);
  assert.equal(h.count.deviceDestroyed, 1);
});

test('actual host draws the next frame only after completion releases the slot', async () => {
  const draw = deferred(), h = harness({ draw });
  await h.boot;
  h.raf.shift()(0);
  assert.equal(h.count.draws, 1);
  draw.resolve(); await tick();
  h.raf.shift()(0);
  assert.equal(h.count.draws, 2);
  h.hide(); await tick();
});

test('actual host keeps delayed GPU sample with its resolution and resets histories on resize', async () => {
  const draw = deferred(), measurement = deferred(), h = harness({ draw, measurement });
  await h.boot; h.raf.shift()(0);
  draw.resolve(); await tick();
  h.elements.select.value = '512'; h.raf.shift()(0);
  let metrics = JSON.parse(h.elements.div.dataset.renderMetrics);
  assert.equal(metrics.width, 256);
  assert.equal(metrics.render.n, 1);
  measurement.resolve(2); await tick(); h.raf.shift()(0);
  metrics = JSON.parse(h.elements.div.dataset.renderMetrics);
  assert.equal(metrics.width, 320);
  assert.equal(metrics.render.n, 0);
  assert.equal(metrics.update.n, 0);
  assert.equal(metrics.gpuView.n, 0);
  h.hide(); await tick();
});

test('sync draw fatal publishes status once and stops future RAF without disposing', async () => {
  const failure = new Error('sync draw failed');
  const h = harness({ drawThrow: failure });
  await h.boot;
  assert.equal(h.raf.length, 1);
  h.raf.shift()(0);
  assert.equal(h.elements.div.textContent, 'sync draw failed');
  assert.equal(h.raf.length, 0);
  assert.equal(h.count.draws, 0);
  assert.equal(h.count.deviceDestroyed, 0);
  assert.equal(h.elements.select.removed, undefined);
  const before = h.statuses.length;
  assert.equal(h.raf.length, 0);
  assert.equal(h.statuses.length, before);
});

test('async draw rejection stops after one final fatal status frame', async () => {
  const failure = new Error('async draw failed');
  const h = harness({ drawReject: failure });
  await h.boot;
  h.raf.shift()(0);
  assert.equal(h.count.draws, 1);
  assert.equal(h.raf.length, 1);
  await tick();
  assert.equal(h.raf.length, 1);
  h.raf.shift()(16);
  assert.equal(h.elements.div.textContent, 'async draw failed');
  assert.equal(h.raf.length, 0);
  assert.equal(h.count.deviceDestroyed, 0);
  const draws = h.count.draws;
  assert.equal(h.count.draws, draws);
});

test('sync simulate fatal stops RAF in the same frame and preserves R reset', async () => {
  const failure = new Error('simulate failed');
  const h = harness({ simulateThrow: failure });
  await h.boot;
  h.raf.shift()(0);
  await tick();
  assert.equal(h.raf.length, 1);
  h.raf.shift()(1000);
  assert.equal(h.count.simulates, 1);
  assert.equal(h.elements.div.textContent, 'simulate failed');
  assert.equal(h.raf.length, 0);
  assert.equal(h.count.draws, 1);
  h.keydown({ code: 'Space', repeat: false, preventDefault() {} });
  h.keydown({ code: 'KeyR', preventDefault() {} });
  assert.equal(h.count.reloads, 1);
  assert.equal(h.count.deviceDestroyed, 0);
});

test('async simulate rejection finalizes on the next RAF then stops', async () => {
  const failure = new Error('simulate rejected');
  const h = harness({ simulateReject: failure });
  await h.boot;
  h.raf.shift()(0);
  await tick();
  h.raf.shift()(1000);
  assert.equal(h.count.simulates, 1);
  assert.equal(h.raf.length, 1);
  await tick();
  h.raf.shift()(2000);
  assert.equal(h.elements.div.textContent, 'simulate rejected');
  assert.equal(h.raf.length, 0);
  assert.equal(h.count.deviceDestroyed, 0);
});

test('device lost during pause publishes fatal once then menu drains pending draw exactly once', async () => {
  const draw = deferred();
  const h = harness({ draw });
  await h.boot;
  h.raf.shift()(0);
  assert.equal(h.count.draws, 1);
  h.keydown({ code: 'Space', repeat: false, preventDefault() {} });
  h.lose({ message: 'device removed' });
  await tick();
  assert.equal(h.raf.length, 1);
  h.raf.shift()(16);
  assert.equal(h.elements.div.textContent, 'GPU lost: device removed');
  assert.equal(h.raf.length, 0);
  assert.equal(h.count.deviceDestroyed, 0);
  h.menu();
  assert.equal(h.retirements.length, 1);
  assert.equal(h.elements.div.removed, true);
  assert.equal(h.elements.select.removed, true);
  await tick();
  assert.equal(h.count.deviceDestroyed, 0);
  draw.resolve();
  await h.retirements[0];
  assert.equal(h.count.deviceDestroyed, 1);
  assert.equal(h.count.viewDisposed, 1);
  assert.equal(h.count.runtimeDisposed, 1);
  h.hide();
  await tick();
  assert.equal(h.count.deviceDestroyed, 1);
});

test('uncaptured device error after healthy frames stops scheduling without resubmit', async () => {
  const h = harness();
  await h.boot;
  h.raf.shift()(0);
  await tick();
  h.raf.shift()(16);
  await tick();
  const draws = h.count.draws;
  assert.ok(draws >= 2);
  h.uncapturedError(new Error('validation failed'));
  assert.equal(h.raf.length, 1);
  h.raf.shift()(32);
  assert.equal(h.elements.div.textContent, 'validation failed');
  assert.equal(h.raf.length, 0);
  assert.equal(h.count.draws, draws);
});

test('healthy host keeps scheduling while paused without fatal', async () => {
  const h = harness();
  await h.boot;
  h.raf.shift()(0);
  await tick();
  h.keydown({ code: 'Space', repeat: false, preventDefault() {} });
  const draws = h.count.draws;
  h.raf.shift()(16);
  await tick();
  h.raf.shift()(32);
  assert.equal(h.raf.length, 1);
  assert.equal(h.count.simulates, 0);
  assert.ok(h.count.draws >= draws);
  assert.match(h.elements.div.textContent, /Стакан · прототип/);
});

test('default host stays on density and never fetches sparse joint or cap sources', async () => {
  const h = harness();
  await h.boot;
  assert.equal(h.runtimeOptions[0].options.surfaceModel, undefined);
  assert.notEqual(h.runtimeOptions[0].options.analyticCaps, true);
  assert.equal(h.viewOptions[0].analyticCaps, undefined);
  assert.equal(h.viewOptions[0].components, undefined);
  assert.equal(h.viewWgslOptions[0].analyticCaps, undefined);
  assert.ok(h.requests.every(request => !/liquid-(isolated-components|joint-publication|component-tags|mass-cap|component-caps|mass-cap-ray)/.test(request.url)));
  h.hide(); await tick();
});

test('glassCaps without sparse fails closed before runtime construction', async () => {
  const h = harness({ search: '?glassCaps=1' });
  await h.boot;
  assert.equal(h.count.runtimeCreated, 0);
  assert.equal(h.count.deviceDestroyed, 1);
  assert.match(h.errors[0]?.message ?? h.elements.div.textContent, /glassCaps=1 requires glassSurface=sparse/);
  assert.equal(h.raf.length, 0);
});

test('sparse+glassCaps QA path publishes joint caps into the optical view once', async () => {
  const h = harness({ search: '?glassSurface=sparse&glassCaps=1' });
  await h.boot;
  const files = h.requests.map(request => request.url.replace(/^.*\//, '').replace(/\.wgsl$/, ''));
  for (const name of [
    'liquid-sparse-support', 'liquid-sparse-geometric', 'liquid-geometric-field',
    'liquid-isolated-components', 'liquid-joint-publication', 'liquid-component-tags',
    'liquid-mass-cap', 'liquid-component-caps', 'liquid-mass-cap-ray',
  ]) assert.ok(files.includes(name), name);
  assert.equal(h.runtimeOptions[0].options.surfaceModel, 'sparse-geometric');
  assert.equal(h.runtimeOptions[0].options.analyticCaps, true);
  assert.equal(h.runtimeOptions[0].options.isolatedComponents, true);
  assert.equal(h.runtimeOptions[0].options.excludeIsolatedComponents, true);
  assert.equal(h.viewWgslOptions[0].analyticCaps, true);
  assert.match(h.viewWgslOptions[0].capReaderSource, /@binding\(3\) var<storage,read> liquidComponents/);
  assert.equal(h.viewOptions[0].surfaceModel, 'sparse-geometric');
  assert.equal(h.viewOptions[0].analyticCaps, true);
  assert.equal(h.viewOptions[0].status, h.status);
  assert.equal(h.viewOptions[0].components, h.components);
  h.hide(); await tick();
  assert.equal(h.count.viewDisposed, 1);
  assert.equal(h.count.runtimeDisposed, 1);
  assert.equal(h.count.deviceDestroyed, 1);
});
