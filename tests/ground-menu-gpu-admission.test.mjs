import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {createCompilerAdmission,compilerPriorityIsForeground} from './helpers/compiler-admission.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('fresh menu exits app bootstrap without allocating a renderer', () => {
  const app = read('../env/browser/app.js');
  const end = app.indexOf('const ACTIVE_SCENE = selectedScene;');
  let shows = 0;
  const events = [];
  const context = {
    URLSearchParams, Set,
    location: { search: '', hostname: 'localhost' },
    sessionStorage: { getItem: () => null },
    document: { addEventListener: (_, fn) => events.push(fn), body: { classList: { add() {} } } },
    window: { EngineSceneMenu: { show: () => shows++ }, createRHI: () => assert.fail('menu allocated RHI') },
  };
  vm.runInNewContext(`${app.slice(0, end)}\nthrow new Error('menu fell through');\n}\ncreateSceneScope();\n})();`, context);
  context.window.__glBrowserAppBoot();
  events.forEach(fn => fn());
  assert.equal(shows, 1);
});

test('active pipeline preparation snapshot stays on active-bank records with bounded fields', () => {
  const source = read('../rhi/webgpu-pro-pipelines.js');
  const start = source.indexOf('  const ACTIVE_PIPELINE_PREP_MAX_ROWS = 32;');
  const end = source.indexOf('  async function createWebGPUProRenderPipelines', start);
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.runInNewContext(`${source.slice(start, end)}\nthis.snapshot = snapshotActivePipelinePreparation;`, context);
  const long = `leaf-${'x'.repeat(120)}`;
  const targetOnly = { id: 'relief-target', state: 'preparing', queuedAt: 0, startedAt: 1, label: 'target' };
  const rows = [
    { id: long, label: `Label\n${'y'.repeat(100)}`, state: 'preparing', queuedAt: 10, startedAt: 20,
      finishedAt: null, queueMs: 10, preparationMs: null, durationMs: null },
    { id: 'atmosphere', state: 'queued', queuedAt: 5, startedAt: null, finishedAt: null,
      queueMs: null, preparationMs: null, durationMs: null, label: 'Atmosphere · pipeline' },
    { id: 'trace', state: 'ready', queuedAt: 0, startedAt: 1, finishedAt: 4,
      queueMs: 1, preparationMs: 3, durationMs: 4, label: 'Trace · pipeline' },
    { id: 'bad', state: 'mystery', queuedAt: -1, label: 'skip' },
    ...Array.from({ length: 40 }, (_, i) => ({
      id: `done-${i}`, state: 'ready', queuedAt: i, startedAt: i, finishedAt: i + 1,
      queueMs: 0, preparationMs: 1, durationMs: 1, label: `done-${i}`,
    })),
  ];
  const reliefPreparation = Object.freeze([targetOnly]);
  const snap = context.snapshot(rows, {
    nowMs: 50,
    stageDistinction: 'combined-cache',
    ownerFor: id => id.startsWith('leaf') ? 'direct' : null,
  });
  assert.equal(snap.format, 'air-active-pipeline-preparation/v1');
  assert.match(snap.scope, /not getReliefSourceStatus/);
  assert.equal(snap.stageDistinction, 'combined-cache');
  assert.equal(snap.activeLeafId.length, 80);
  assert.equal(snap.activeLeafOwner, 'direct');
  assert.equal(snap.preparing.length, 1);
  assert.equal(snap.preparing[0].elapsedMs, 30);
  assert.equal(snap.preparing[0].label.includes('\n'), false);
  assert.equal(snap.queued.length, 1);
  assert.equal(snap.queued[0].elapsedMs, 45);
  assert.equal(snap.terminal.length, 32);
  assert.equal(snap.terminal[0].id, 'trace');
  assert.equal(JSON.stringify(snap).includes('relief-target'), false);
  assert.deepEqual(reliefPreparation, [targetOnly]);
  const unsplit = context.snapshot([], { nowMs: 0, stageDistinction: 'shader-then-pipeline' });
  assert.equal(unsplit.stageDistinction, 'shader-then-pipeline');
  assert.equal(unsplit.activeLeafId, null);
  assert.equal(unsplit.activeLeafOwner, null);
});

test('closing shader admission prevents pipeline submission after shader validation', async () => {
  const source = read('../rhi/webgpu-pro-pipelines.js');
  const start = source.indexOf('    function notePreparation(bank, id, state)');
  const skyStart = source.indexOf('    if (skyFrame) {', start);
  const end = skyStart < 0 ? source.indexOf('    const prepareCanonicalCore =', start) : skyStart;
  assert.ok(start > 0 && end > start, 'extract compilePass before graph initialization');
  let validate;
  const pending = new Promise(resolve => { validate = resolve; });
  let enterValidation;
  const validationEntered = new Promise(resolve => { enterValidation = resolve; });
  const context = {
    compilePromises: {}, pipelines: {}, transports: {},
    AERIAL_FIELD_ENTRIES: {},hasSunLens:()=>false,
    createCompilerAdmission, compilerPriorityIsForeground, retainForeground: promise => promise,
    pipelineCache: null, proPrimarySkyMiss: false, pointSampleFusion: true, globalSupportStep: true, atmosphereQueryBudget: 0,
    signal: undefined, primaryTransmission: true, primaryWater: true, worldGeometry: true, orbitalGeometry: true, lineLighting: true, globalRelief: false, cooperativeAtmosphere: false, spatialAtmosphere: false, cloudTransport: true, skyFrame: false, skyViewLut: false, reliefFrame: false,
    performance: { now: () => 0 }, console: { info() {} },
    stageOwner: () => null, buildRayPassWGSL: () => 'shader', ray: {}, maxSpheres: 1,
    reportStage: (_, work) => work(), passLabel: () => 'test',
    assertShaderClean: () => { enterValidation(); return pending; },
    device: { createShaderModule: () => ({}), createComputePipelineAsync: () => assert.fail('closed owner submitted pipeline') },
    PASSES: { trace: { entryPoints: { compute: 'main' } } },
    ensurePipelineLayout: () => ({}),
  };
  vm.runInNewContext(`let compilationStopped = false;
    const activeBank = { pipelines, compilePromises, cloudTransport: true, compilePriorities: new Map(), preparationRecords: new Map() };
    const requireBankOpen = () => { if (compilationStopped) throw Error('Pro renderer disposed'); };
    const compilerAdmission = createCompilerAdmission({ canStartBackground: () => true, assertOpen: requireBankOpen });
    ${source.slice(start, end)}
    this.compile = compilePass; this.stop = () => { compilationStopped = true; };`, context);
  const compilation = context.compile('trace');
  await validationEntered;
  context.stop();
  validate();
  await assert.rejects(compilation, /disposed/);
  await assert.rejects(context.compile('trace'), /disposed/);
});
