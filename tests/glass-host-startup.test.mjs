import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import * as lifetime from '../env/browser/glass-liquid-lifetime.mjs';
import * as feedback from '../engine/game/glass-gpu-feedback.mjs';
import * as sparseFeedback from '../engine/game/glass-sparse-feedback.mjs';
import * as rigidFeedbackQueue from '../rhi/liquid-rigid-feedback-queue.mjs';
import * as reactionMerge from '../engine/game/glass-reaction-merge.mjs';

// Execute the actual host, replacing its GPU endpoints rather than its control flow.
const host = transformSync(readFileSync(new URL('../env/browser/glass-liquid.mjs', import.meta.url), 'utf8'), { format: 'cjs' }).code
  .replace(/import\(("\/vendor\/jolt-physics\/dist\/jolt-physics\.wasm-compat\.js"|"\.\.\/\.\.\/engine\/game\/glass-rigid-frame\.mjs"|"\.\.\/\.\.\/engine\/game\/glass-reaction-merge\.mjs")\)/g, 'Promise.resolve(require($1))');
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function harness(gates = {}) {
  const count = { deviceRequests: 0, deviceDestroyed: 0, runtimeCreated: 0, draws: 0,
    runtimeDisposed: 0, viewDisposed: 0, readbackDestroyed: 0, unconfigured: 0, submits: 0,
    simulationSteps: 0 };
  const listeners = {}, documentListeners = {}, raf = [], errors = [], requests = [], elements = {};
  let mapped = false, feedbackReads = 0, mapCalls = 0;
  const order = [];
  const device = {
    lost: new Promise(() => {}), addEventListener() {},
    destroy() { count.deviceDestroyed++; },
    createBuffer() {
      return {
        mapAsync: async () => {
          const call = ++mapCalls;
          await gates.map?.promise;
          if (call > 1) await gates.frameMap?.promise;
          mapped = true;
        },
        getMappedRange: () => new ArrayBuffer(80),
        unmap: () => { mapped = false; },
        destroy() { assert.equal(mapped, false); count.readbackDestroyed++; },
      };
    },
    createCommandEncoder: () => ({ copyBufferToBuffer() {}, finish: () => ({}) }),
    queue: { submit() { count.submits++; } },
  };
  const runtime = {
    initialized: Promise.resolve(),
    renderData: { field: {}, status: {}, feedbackOptions: {} },
    submitFrame() {
      count.simulationSteps++;
      const frameId = count.simulationSteps;
      const snapshot={frameId,accepted:true,ownerGeneration:1,bodyGeneration:1,solverFrameGeneration:1,
        momentReference:'solver-origin-v1',linear:[Math.fround(.1),0,0],angular:[0,0,0]};
      return { boundaryCompletion:gates.boundaryFence?.promise??Promise.resolve(),
        simulation: { status: {}, ...(gates.boundary?{boundaryReaction:{snapshot:{
          async read(){await gates.capillary?.promise;return snapshot;},cancel(){},
        }}}:{}), ...(gates.rigid ? { contactReaction: { impulse: { snapshot: {
        async read() { await gates.reaction?.promise; return snapshot; },
        cancel() {},
      } } } } : {}) }, render: { completion: gates.simulation?.promise ?? Promise.resolve() } };
    },
    async dispose() { count.runtimeDisposed++; },
  };
  const renderer = { async dispose() { count.viewDisposed++; }, draw() {
    count.submits++; count.draws++; return { completion: gates.draw?.promise ?? Promise.resolve(),
      measurement: gates.measurement?.promise ?? null };
  } };
  const context = { configure() {}, unconfigure() { count.unconfigured++; }, getCurrentTexture: () => ({ createView: () => ({}) }) };
  const canvas = { getContext: () => context, addEventListener() {}, clientWidth: 320, clientHeight: 200 };
  const scene = {
    floorY: 0, fixedStep: 1 / 120, vessel: { pose: {} },
    surfaceRuntime: Object.freeze({ fitSurfaceDomain: true, growDomain: true, nodeCapacity: 1048576 }),
  };
  const modules = {
    '../../engine/game/glass-reaction-merge.mjs':reactionMerge,
    '../../rhi/liquid-rigid-feedback-queue.mjs': rigidFeedbackQueue,
    '/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js': { default: async () => ({}) },
    '../../engine/game/glass-rigid-frame.mjs': { createGlassRigidFramePlanner() {} },
    '../../engine/game/glass-rigid-world.mjs': { createGlassRigidWorld: () => {
      if (!gates.rigid) throw Error('unexpected rigid prototype activation');
      return { reactionCapture: {},
        prepare(_intent, dt) {
          order.push('prepare');
          const packet = new Float32Array(28); packet[3] = dt;
          return { packets: [packet], commit() { order.push('commit'); }, cancel() { order.push('cancel'); } };
        },
        applyReaction() { order.push('reaction'); return {}; }, getSnapshot: () => ({}), dispose() {},
      };
    } },
    '../../engine/game/glass-liquid-scene.mjs': { createGlassLiquidScene: () => scene },
    '../../engine/game/glass-view-camera.mjs': { packGlassViewCamera: () => new Float32Array(20) },
    '../../rhi/glass-liquid-runtime.mjs': { createGlassLiquidRuntime: async (_device, _scene, _sources, options) => {
      count.runtimeCreated++;
      assert.ok(options.signal instanceof AbortSignal);
      assert.equal(options.fitSurfaceDomain, true);
      assert.equal(options.growDomain, true);
      assert.equal(options.nodeCapacity, 1048576);
      if (gates.runtimeFailure) throw gates.runtimeFailure;
      await gates.runtime?.promise;
      return runtime;
    } },
    '../../rhi/glass-liquid-view.mjs': { createGlassLiquidView: async () => { await gates.view?.promise; return renderer; } },
    '../../engine/water/vessel-controls.mjs': { mapVesselControls: () => ({ active: false }) },
    '../../engine/game/glass-control-frame.mjs': { prepareGlassControlFrame: () => [new Float32Array(28)] },
    '../../engine/game/glass-gpu-feedback.mjs': { ...feedback, decodeGlassGpuFeedback: () => {
      if (++feedbackReads > 1 && gates.feedbackFailure) throw gates.feedbackFailure;
      return { position: {}, orientation: {}, clock: gates.rigid ? count.simulationSteps * Math.fround(scene.fixedStep) : 0 };
    } },
    '../../engine/game/glass-sparse-feedback.mjs': sparseFeedback,
    './glass-liquid-lifetime.mjs': lifetime,
  };
const window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener() {}, location: { search:gates.search??(gates.rigid?(gates.boundary?'?glassRigid=1&glassBoundary=1':'?glassRigid=1'):''), reload() {} },
    EngineShaderChunks: { webgpuRay: { createGlassLiquidViewWGSL: () => '' } },
  };
  vm.runInNewContext(host, {
    module: { exports: {} },
    require: name => { assert.ok(modules[name], name); return modules[name]; },
    window, document: {
      readyState: 'loading', body: { append() {} },
      createElement: tag => {
        const element = { style: {}, dataset: {}, value: '256', append() {} };
        if (tag === 'div' || tag === 'select') elements[tag] = element;
        return element;
      },
      getElementById: () => canvas,
      addEventListener: (type, fn) => { documentListeners[type] = fn; },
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
  const boot = documentListeners.DOMContentLoaded();
  return { count, requests, errors, raf, boot, elements, order,
    keydown: event => documentListeners.keydown(event),
    hide: () => listeners.pagehide({ persisted: false }) };
}
test('mixed host requires capillary and boundary retirement before commit; rejected fence cancels plan',async()=>{
  const capillary=deferred(),boundaryFence=deferred(),h=harness({rigid:true,boundary:true,capillary,boundaryFence});
  await h.boot;h.raf.shift()(20);await tick();
  assert.ok(h.order.includes('prepare'));assert.ok(!h.order.includes('commit'));
  capillary.resolve();await tick();assert.ok(!h.order.includes('commit'));
  boundaryFence.reject(Error('boundary fence fault'));await tick();await tick();
  assert.ok(h.order.includes('cancel'));assert.ok(!h.order.includes('commit'));assert.ok(!h.order.includes('reaction'));
  h.raf.shift()(40);await tick();
  assert.match(h.elements.div.textContent,/boundary fence fault/);
  await h.hide();
});
test('mixed browser query conflicts reject before any device or shader request',async()=>{
  for(const search of ['?glassBoundary=1','?glassBoundary=1&glassRigid=1&glassCapillary=1']){
    const h=harness({search});await h.boot;
    assert.equal(h.count.deviceRequests,0);assert.equal(h.requests.length,0);
    assert.match(h.elements.div.textContent,/requires|exclusive/);await h.hide();
  }
});

for (const resolutionOrder of [['surface', 'publication', 'reaction'], ['reaction', 'surface', 'publication'], ['publication', 'reaction', 'surface']]) {
  test(`coupled host awaits all gates in ${resolutionOrder.join('/')} order`, async () => {
    const surface = deferred(), publication = deferred(), reaction = deferred();
    const gates = { surface, publication, reaction };
    const h = harness({ rigid: true, simulation: surface, frameMap: publication, reaction });
    await h.boot; h.raf.shift()(20); await tick();
    assert.deepEqual(h.order, ['prepare']);
    for (const gate of resolutionOrder.slice(0, 2)) {
      gates[gate].resolve(); await tick();
      assert.deepEqual(h.order, ['prepare'], 'no commit or next prepare before all gates');
    }
    gates[resolutionOrder[2]].resolve(); await tick(); await tick();
    assert.deepEqual(h.order, ['prepare', 'commit', 'reaction', 'prepare', 'commit', 'reaction']);
    h.hide(); await tick();
  });
}

test('coupled rejection and pagehide retire both pending feedback reads before destruction', async () => {
  const surface = deferred(), publication = deferred(), reaction = deferred();
  const h = harness({ rigid: true, simulation: surface, frameMap: publication, reaction });
  await h.boot; h.raf.shift()(20); await tick();
  surface.reject(Error('surface rejected before maps')); await tick();
  assert.deepEqual(h.order, ['prepare', 'cancel']);
  h.hide(); await tick();
  assert.equal(h.count.deviceDestroyed, 0); assert.equal(h.count.readbackDestroyed, 0);
  publication.resolve(); await tick();
  assert.equal(h.count.deviceDestroyed, 0);
  reaction.reject(Error('reaction map rejected')); await tick(); await tick();
  assert.equal(h.count.deviceDestroyed, 1); assert.equal(h.count.readbackDestroyed, 1);
  assert.equal(h.count.simulationSteps, 1);
});

test('paused RAF discards backlog and resume admits only new time after pending coupled feedback', async () => {
  const surface = deferred(), h = harness({ rigid: true, simulation: surface });
  await h.boot; h.raf.shift()(50); await tick();
  h.keydown({ code: 'Space', repeat: false, preventDefault() {} });
  h.raf.shift()(100); surface.resolve(); await tick();
  assert.deepEqual(h.order, ['prepare', 'commit', 'reaction']);
  h.keydown({ code: 'Space', repeat: false, preventDefault() {} });
  h.raf.shift()(100); await tick();
  assert.equal(h.count.simulationSteps, 1, 'no pre-pause catchup on resume');
  h.raf.shift()(110); await tick();
  assert.equal(h.count.simulationSteps, 2);
  h.hide(); await tick();
});

test('host drains admitted simulation backlog after completion without another RAF', async () => {
  const simulation = deferred(), h = harness({ simulation });
  await h.boot;
  h.raf.shift()(50);
  assert.equal(h.count.simulationSteps, 1);
  await tick();
  assert.equal(h.count.submits, 3, 'publication copy queues before surface completion, alongside draw');
  assert.equal(h.count.simulationSteps, 1, 'never overlap outstanding simulation');
  simulation.resolve(); await tick(); await tick();
  assert.equal(h.count.simulationSteps, 2, 'two25ms steps consume admitted50ms without another RAF');
  h.hide(); await tick();
  assert.equal(h.count.deviceDestroyed, 1);
});

for (const stop of ['pause', 'pagehide', 'failure']) {
  test(`host cannot drain simulation backlog after ${stop}`, async () => {
    const simulation = deferred(), h = harness({ simulation });
    await h.boot; h.raf.shift()(50);
    if (stop === 'pause') h.keydown({ code: 'Space', repeat: false, preventDefault() {} });
    if (stop === 'pagehide') h.hide();
    const before = h.count.simulationSteps;
    if (stop === 'failure') simulation.reject(Error('injected surface completion failure'));
    else simulation.resolve();
    await tick(); await tick();
    assert.equal(h.count.simulationSteps, before);
    h.hide(); await tick();
  });
}

test('eager drain stops on publication feedback rejection without advancing another step', async () => {
  const h = harness({ feedbackFailure: Error('injected root publication rejection') });
  await h.boot; h.raf.shift()(50); await tick();
  assert.equal(h.count.simulationSteps, 1);
  h.raf.shift()(100); await tick();
  assert.equal(h.count.simulationSteps, 1);
  assert.match(h.elements.div.textContent, /root publication rejection/);
  h.hide(); await tick();
});

test('eager drain consumes only the bounded backlog after a long presentation gap', async () => {
  const h = harness();
  await h.boot; h.raf.shift()(2000); await tick();
  assert.equal(h.count.simulationSteps, 10, 'max0.25s admitted in25ms authored steps');
  h.raf.shift()(2000);
  const metrics = JSON.parse(h.elements.div.dataset.renderMetrics);
  assert.equal(metrics.dropped, 1.75);
  assert.equal(h.count.simulationSteps, 10);
  h.hide(); await tick();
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
