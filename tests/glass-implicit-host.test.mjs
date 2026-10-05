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
import {
  applyGlassLiquidQueryTransition,
  glassLiquidComputeFilenames,
  glassLiquidRuntimeOptions,
  resolveGlassLiquidHostMode,
} from '../env/browser/glass-liquid.mjs';

const DEFAULT_SHADERS = ['contact', 'motion', 'density', 'frame', 'root', 'surface'];
const SHARED_BOUNDARY = ['boundaryEnergy', 'boundaryKick', 'boundaryPose', 'rigidReaction', 'floorBoundary'];
const EXPLICIT_ONLY = ['boundaryNeighbors', 'boundaryCounts'];
const IMPLICIT_ONLY = ['implicitFloor'];

test('default host mode stays explicit and does not opt into implicitBoundary', () => {
  const mode = resolveGlassLiquidHostMode('');
  assert.deepEqual(mode, {
    rigidEnabled: false, boundaryEnabled: false, capillaryEnabled: false,
    implicitBoundary: false, sparseEnabled: false,
  });
  assert.deepEqual(Object.keys(glassLiquidComputeFilenames(mode)), DEFAULT_SHADERS);
  const options = glassLiquidRuntimeOptions({ surfaceRuntime: { fitSurfaceDomain: true } }, mode);
  assert.equal('mixedBoundary' in options, false);
  assert.equal('implicitBoundary' in options, false);
});

test('explicit glassBoundary=1 keeps mixedBoundary and CSR count sources', () => {
  const mode = resolveGlassLiquidHostMode('?glassRigid=1&glassBoundary=1');
  assert.equal(mode.implicitBoundary, false);
  const names = glassLiquidComputeFilenames(mode);
  for (const key of SHARED_BOUNDARY) assert.ok(names[key], key);
  for (const key of EXPLICIT_ONLY) assert.ok(names[key], key);
  for (const key of IMPLICIT_ONLY) assert.equal(names[key], undefined);
  const options = glassLiquidRuntimeOptions({ surfaceRuntime: {} }, mode);
  assert.equal(options.mixedBoundary, true);
  assert.equal('implicitBoundary' in options, false);
  assert.equal(options.contactReaction, true);
});

test('glassFloor=implicit loads implicitFloor and omits neighbor/count sources', () => {
  const mode = resolveGlassLiquidHostMode('?glassRigid=1&glassBoundary=1&glassFloor=implicit');
  assert.equal(mode.implicitBoundary, true);
  const names = glassLiquidComputeFilenames(mode);
  assert.equal(names.implicitFloor, 'liquid-implicit-floor');
  for (const key of SHARED_BOUNDARY) assert.ok(names[key], key);
  for (const key of EXPLICIT_ONLY) assert.equal(names[key], undefined, key);
  const options = glassLiquidRuntimeOptions({ surfaceRuntime: { growDomain: true } }, mode, { signal: {} });
  assert.equal(options.implicitBoundary, true);
  assert.equal('mixedBoundary' in options, false);
  assert.equal(options.growDomain, true);
  assert.ok(options.signal);
});

test('implicit floor remains mutually exclusive with missing boundary/rigid and capillary', () => {
  assert.throws(() => resolveGlassLiquidHostMode('?glassFloor=implicit'), /requires/);
  assert.throws(() => resolveGlassLiquidHostMode('?glassRigid=1&glassFloor=implicit'), /requires/);
  assert.throws(() => resolveGlassLiquidHostMode('?glassBoundary=1&glassFloor=implicit'), /requires/);
  assert.throws(() => resolveGlassLiquidHostMode('?glassBoundary=1&glassRigid=1&glassCapillary=1'), /exclusive/);
  assert.throws(() => resolveGlassLiquidHostMode(
    '?glassBoundary=1&glassRigid=1&glassCapillary=1&glassFloor=implicit'), /exclusive/);
});

test('floor toggle keeps physics query flags; turning off rigid/boundary drops glassFloor', () => {
  const implicit = 'https://air.invalid/?glassRigid=1&glassBoundary=1&glassFloor=implicit&glassProfile=1';
  const explicit = applyGlassLiquidQueryTransition(implicit, 'floor-explicit');
  assert.equal(explicit.searchParams.get('glassFloor'), null);
  assert.equal(explicit.searchParams.get('glassRigid'), '1');
  assert.equal(explicit.searchParams.get('glassBoundary'), '1');
  assert.equal(explicit.searchParams.get('glassProfile'), '1');
  const back = applyGlassLiquidQueryTransition(explicit, 'floor-implicit');
  assert.equal(back.searchParams.get('glassFloor'), 'implicit');
  assert.equal(back.searchParams.get('glassCapillary'), null);
  const noBoundary = applyGlassLiquidQueryTransition(implicit, 'disable-boundary');
  assert.equal(noBoundary.searchParams.get('glassFloor'), null);
  assert.equal(noBoundary.searchParams.get('glassRigid'), '1');
  assert.equal(noBoundary.searchParams.get('glassBoundary'), null);
  const noRigid = applyGlassLiquidQueryTransition(implicit, 'disable-rigid');
  assert.equal(noRigid.searchParams.get('glassFloor'), null);
  assert.equal(noRigid.searchParams.get('glassRigid'), null);
  assert.equal(noRigid.searchParams.get('glassBoundary'), null);
});

const host = transformSync(readFileSync(new URL('../env/browser/glass-liquid.mjs', import.meta.url), 'utf8'), { format: 'cjs' }).code
  .replace(/import\(("\/vendor\/jolt-physics\/dist\/jolt-physics\.wasm-compat\.js"|"\.\.\/\.\.\/engine\/game\/glass-rigid-frame\.mjs"|"\.\.\/\.\.\/engine\/game\/glass-reaction-merge\.mjs")\)/g, 'Promise.resolve(require($1))');
const tick = () => new Promise(resolve => setImmediate(resolve));

function implicitHarness() {
  const counts = { merge: 0, apply: 0 };
  const requests = [];
  let runtimeOptions = null;
  const device = {
    lost: new Promise(() => {}), addEventListener() {},
    destroy() {},
    createBuffer() {
      return {
        mapAsync: async () => {},
        getMappedRange: () => new ArrayBuffer(80),
        unmap() {},
        destroy() {},
      };
    },
    createCommandEncoder: () => ({ copyBufferToBuffer() {}, finish: () => ({}) }),
    queue: { submit() {} },
  };
  const runtime = {
    initialized: Promise.resolve(),
    renderData: { field: {}, status: {}, feedbackOptions: {} },
    submitFrame() {
      const snapshot = {
        accepted: true, frameId: 1, ownerGeneration: 1, bodyGeneration: 1, solverFrameGeneration: 1,
        momentReference: 'solver-origin-v1', linear: [Math.fround(.1), 0, 0], angular: [0, 0, 0],
      };
      return {
        boundaryCompletion: Promise.resolve(),
        simulation: {
          status: {},
          boundaryReaction: { snapshot: { async read() { return snapshot; }, cancel() {} } },
          contactReaction: { impulse: { snapshot: { async read() { return snapshot; }, cancel() {} } } },
        },
        render: { completion: Promise.resolve() },
      };
    },
    async dispose() {},
  };
  const renderer = { async dispose() {}, draw() { return { completion: Promise.resolve(), measurement: null }; } };
  const canvas = { getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) }), addEventListener() {}, clientWidth: 320, clientHeight: 200 };
  const scene = { floorY: 0, fixedStep: 1 / 120, vessel: { pose: {} }, surfaceRuntime: Object.freeze({ fitSurfaceDomain: true, growDomain: true, nodeCapacity: 1048576 }) };
  const documentListeners = {};
  const raf = [];
  vm.runInNewContext(host, {
    module: { exports: {} },
    require: name => ({
      '../../engine/game/glass-reaction-merge.mjs': {
        mergeGlassReactions(...args) {
          counts.merge++;
          return reactionMerge.mergeGlassReactions(...args);
        },
      },
      '../../rhi/liquid-rigid-feedback-queue.mjs': rigidFeedbackQueue,
      '/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js': { default: async () => ({}) },
      '../../engine/game/glass-rigid-frame.mjs': { createGlassRigidFramePlanner() {} },
      '../../engine/game/glass-rigid-world.mjs': { createGlassRigidWorld: () => ({
        reactionCapture: {},
        prepare(_intent, dt) {
          const packet = new Float32Array(28); packet[3] = dt;
          return { packets: [packet], commit() {}, cancel() {} };
        },
        applyReaction() { counts.apply++; return {}; },
        getSnapshot: () => ({}), dispose() {},
      }) },
      '../../engine/game/glass-liquid-scene.mjs': { createGlassLiquidScene: () => scene },
      '../../engine/game/glass-view-camera.mjs': { packGlassViewCamera: () => new Float32Array(20) },
      '../../rhi/glass-liquid-runtime.mjs': { createGlassLiquidRuntime: async (_device, _scene, _sources, options) => {
        runtimeOptions = options;
        return runtime;
      } },
      '../../rhi/glass-liquid-view.mjs': { createGlassLiquidView: async () => renderer },
      '../../engine/water/vessel-controls.mjs': { mapVesselControls: () => ({ active: false }) },
      '../../engine/game/glass-control-frame.mjs': { prepareGlassControlFrame: () => [new Float32Array(28)] },
      '../../engine/game/glass-gpu-feedback.mjs': { ...feedback, decodeGlassGpuFeedback: () => ({ position: {}, orientation: {}, clock: Math.fround(1 / 120) }) },
      '../../engine/game/glass-sparse-feedback.mjs': sparseFeedback,
      './glass-liquid-lifetime.mjs': lifetime,
    }[name]),
    window: {
      addEventListener() {}, removeEventListener() {},
      location: { search: '?glassRigid=1&glassBoundary=1&glassFloor=implicit', href: 'https://air.invalid/?glassRigid=1&glassBoundary=1&glassFloor=implicit', reload() {} },
      EngineShaderChunks: { webgpuRay: { createGlassLiquidViewWGSL: () => '' } },
    },
    document: {
      readyState: 'loading', body: { append() {} },
      createElement: () => ({ style: {}, dataset: {}, value: '256', append() {}, textContent: '', title: '' }),
      getElementById: () => canvas,
      addEventListener: (type, fn) => { documentListeners[type] = fn; },
    },
    sessionStorage: { getItem: () => 'glass-liquid' }, isSecureContext: true,
    navigator: { gpu: {
      requestAdapter: async () => ({ requestDevice: async () => device }),
      getPreferredCanvasFormat: () => 'rgba8unorm',
    } },
    fetch: async (url) => { requests.push(url); return { ok: true, text: async () => '// mock WGSL' }; },
    GPUBufferUsage: { MAP_READ: 1, COPY_DST: 8 }, GPUMapMode: { READ: 1 },
    performance: { now: () => 0 }, requestAnimationFrame: callback => { raf.push(callback); return raf.length; },
    console: { error() {} }, structuredClone, URLSearchParams, URL,
  });
  return { boot: documentListeners.DOMContentLoaded(), counts, requests, raf, options: () => runtimeOptions };
}

test('implicit host fetches implicit sources and applies merged reaction once', async () => {
  const h = implicitHarness();
  await h.boot;
  const files = h.requests.map(url => String(url).slice(String(url).lastIndexOf('/') + 1));
  assert.ok(files.includes('liquid-implicit-floor.wgsl'));
  assert.ok(!files.includes('liquid-boundary-neighbors.wgsl'));
  assert.ok(!files.includes('liquid-boundary-count.wgsl'));
  assert.equal(h.options().implicitBoundary, true);
  assert.equal(h.options().mixedBoundary, undefined);
  h.raf.shift()(20);
  await tick();
  await tick();
  assert.equal(h.counts.merge, 1);
  assert.equal(h.counts.apply, 1);
});
