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

test('closing shader admission prevents pipeline submission after shader validation', async () => {
  const source = read('../rhi/webgpu-pro-pipelines.js');
  const start = source.indexOf('    async function compilePass(');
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
    localEmitterDemand: false, localShadowQueries: false, dryWaterSource: false,
    lineLightGeometry: true, atmosphereQueryBudget: 0,
    notePreparation() {},
    createCompilerAdmission, compilerPriorityIsForeground, retainForeground: promise => promise,
    pipelineCache: null, proPrimarySkyMiss: false, primarySkyQueries: false, pointSampleFusion: true, globalSupportStep: true, onStage:undefined,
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
