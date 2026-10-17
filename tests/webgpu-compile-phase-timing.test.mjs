import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';

const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
const shader = '@compute @workgroup_size(1) fn traceMain() {}';
const durations = { assemblyMs: 2, moduleCreateMs: 3, moduleCheckMs: 5, layoutMs: 7, pipelineMs: 11 };
const plain = value => JSON.parse(JSON.stringify(value));
const deferred = () => {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
};

async function fixture({ fail, sync = false, pending, scheduling = true } = {}) {
  let now = 0;
  const records = [], logs = [], modules = [], descriptors = [], layoutDescriptors = [], calls = [];
  const failure = new Error(`injected ${fail}`);
  const work = (phase, result) => {
    calls.push(phase);
    now += durations[phase];
    if (fail === phase && phase !== 'moduleCheckMs') throw failure;
    return result;
  };
  const module = { getCompilationInfo: async () => work('moduleCheckMs', {
    messages: fail === 'moduleCheckMs' ? [{ type: 'error', message: 'invalid shader' }] : [],
  }) };
  const pipeline = { kind: 'pipeline' };
  const device = {
    createBindGroupLayout: descriptor => ({ descriptor }),
    createPipelineLayout: descriptor => {
      layoutDescriptors.push(descriptor);
      return work('layoutMs', { kind: 'layout' });
    },
    createShaderModule: descriptor => {
      modules.push(descriptor);
      return work('moduleCreateMs', module);
    },
    createComputePipeline: descriptor => {
      descriptors.push(descriptor);
      return work('pipelineMs', pipeline);
    },
  };
  if (!sync) device.createComputePipelineAsync = async descriptor => {
    descriptors.push(descriptor);
    work('pipelineMs');
    if (pending) await pending.promise;
    return pipeline;
  };
  const manifest = {
    buildRayPassWGSL: (ray, id, params) => {
      assert.equal(id, 'trace');
      assert.deepEqual(plain(params), {
        maxSpheres: 13, worldGeometry: true, surfaceWater: true, verifiedWaterLaunch: false,
      });
      return work('assemblyMs', shader);
    },
    GLASS_TRANSPORT_STAGES: [], SPECULAR_TRANSPORT_STAGES: [],
    DIRECT_TRANSPORT_STAGES: [], GLOSSY_TRANSPORT_STAGES: [],
    PASSES: { trace: { label: 'Trace', entryPoints: { compute: 'traceMain' } } },
    PRO_RENDER_CORE_ORDER: [], PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: [],
  };
  const context = {
    window: { EngineRayPassManifest: manifest, EngineShaderChunks: { webgpuRay: {} } },
    GPUShaderStage: { COMPUTE: 4 }, performance: { now: () => now },
    console: { info: (...args) => {
      logs.push(args);
      if (typeof args[0] === 'string' && args[0].startsWith('[WebGPU] compile-timing ')) {
        assert.equal(args.length, 1, 'timing must be one machine-readable console message');
        records.push(JSON.parse(args[0].slice('[WebGPU] compile-timing '.length)));
      }
    } },
  };
  vm.runInNewContext(source, context, { filename: 'webgpu-pro-pipelines.js' });
  const api = await context.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 13,
    onStage: async (label, callback) => {
      const delay = scheduling ? 100 : 0;
      now += delay;
      try { return await callback(); }
      finally { now += delay; }
    },
  });
  return { api, records, logs, modules, descriptors, layoutDescriptors, calls, pipeline, module,
    failure, advance: ms => { now += ms; } };
}

function assertRecord(record, expected) {
  assert.deepEqual(record, { passId: 'trace', status: 'ready', sourceChars: shader.length,
    ...durations, totalMs: 428, ...expected });
  for (const key of [...Object.keys(durations), 'totalMs']) {
    if (record[key] !== null) assert.ok(Number.isFinite(record[key]) && record[key] >= 0, key);
  }
}

test('actual compilePass reports only work durations and preserves shader/descriptor contracts', async () => {
  const state = await fixture();
  assert.equal(await state.api.compilePass('trace'), state.pipeline);
  assert.equal(state.records.length, 1);
  assertRecord(state.records[0]);
  assert.deepEqual(state.calls, Object.keys(durations));
  assert.deepEqual(plain(state.modules), [{ code: shader, label: 'pro-trace' }]);
  assert.deepEqual(Object.keys(state.descriptors[0]).sort(), ['compute', 'label', 'layout']);
  assert.equal(state.descriptors[0].label, 'pro-trace-pipeline');
  assert.deepEqual(plain(state.descriptors[0].layout), { kind: 'layout' });
  assert.deepEqual(Object.keys(state.descriptors[0].compute).sort(), ['entryPoint', 'module']);
  assert.equal(state.descriptors[0].compute.module, state.module);
  assert.equal(state.descriptors[0].compute.entryPoint, 'traceMain');
  assert.equal(state.layoutDescriptors.length, 1);
  assert.equal(state.layoutDescriptors[0].bindGroupLayouts.length, 2);
});

test('pending async pipeline is timed through settlement and same-pass work is deduplicated', async () => {
  const pending = deferred();
  const state = await fixture({ pending });
  const first = state.api.compilePass('trace');
  const second = state.api.compilePass('trace');
  await tick();
  assert.equal(state.descriptors.length, 1);
  assert.deepEqual(state.records, [], 'finally must not run while driver promise is pending');
  assert.equal(state.logs.filter(args => args[0].startsWith('[WebGPU] ready ')).length, 0);
  state.advance(37);
  pending.resolve();
  assert.deepEqual(await Promise.all([first, second]), [state.pipeline, state.pipeline]);
  assert.equal(await state.api.compilePass('trace'), state.pipeline);
  assert.equal(state.records.length, 1);
  assertRecord(state.records[0], { pipelineMs: 48, totalMs: 465 });
  assert.equal(state.logs.filter(args => args[0].startsWith('[WebGPU] ready ')).length, 1);
  assert.deepEqual(state.calls, Object.keys(durations));
});

test('synchronous pipeline fallback and quiet compilation retain phase timing', async () => {
  const state = await fixture({ sync: true });
  assert.equal(await state.api.compilePass('trace', { quiet: true }), state.pipeline);
  assert.equal(state.records.length, 1);
  assertRecord(state.records[0], { totalMs: 28 });
  assert.equal(state.descriptors.length, 1);
});

for (const phase of Object.keys(durations)) {
  test(`failure in ${phase} stays rejected, records the failed phase, and skips later work`, async () => {
    const state = await fixture({ fail: phase, scheduling: false });
    await assert.rejects(state.api.compilePass('trace'), error => {
      if (phase === 'moduleCheckMs') assert.match(error.message, /invalid shader/);
      else assert.equal(error, state.failure);
      return true;
    });
    const phases = Object.keys(durations);
    const executed = phases.slice(0, phases.indexOf(phase) + 1);
    const expected = Object.fromEntries(phases.map(key => [key, executed.includes(key) ? durations[key] : null]));
    assert.equal(state.records.length, 1);
    assertRecord(state.records[0], { ...expected, status: 'failed', failedPhase: phase,
      sourceChars: phase === 'assemblyMs' ? null : shader.length,
      totalMs: executed.reduce((sum, key) => sum + durations[key], 0) });
    assert.deepEqual(state.calls, executed);
    assert.equal(state.descriptors.length, phase === 'pipelineMs' ? 1 : 0);
    assert.equal(state.logs.filter(args => args[0].startsWith('[WebGPU] ready ')).length, 0);
    assert.equal(state.api.pipelines.trace, undefined);
  });
}

function graphFixture() {
  const start = source.indexOf('    const transportGraph =');
  const end = source.indexOf('    const transportLayouts =', start);
  assert.ok(start >= 0 && end > start);
  let now = 0, fail = false, builds = 0;
  const records = [], cache = {}, ray = {}, params = {};
  const graph = { files: {}, manifest: {} };
  const context = {
    transportGraphs: cache, ray, shaderParams: params,
    transports: { direct: { build: (actualRay, actualParams) => {
      assert.equal(actualRay, ray); assert.equal(actualParams, params);
      builds++; now += 23;
      if (fail) throw null;
      return graph;
    } } },
    performance: { now: () => now },
    console: { info: message => {
      assert.ok(message.startsWith('[WebGPU] graph-timing '));
      records.push(JSON.parse(message.slice('[WebGPU] graph-timing '.length)));
    } },
  };
  vm.runInNewContext(source.slice(start,end)+'\nthis.query=transportGraph;',context);
  return { records, graph, cache, query: context.query, get builds() { return builds; },
    setFail: value => { fail = value; } };
}

test('shared graph assembly is separately timed once and cached identity is unchanged', () => {
  const state = graphFixture();
  assert.equal(state.query('direct'),state.graph);
  assert.equal(state.query('direct'),state.graph);
  assert.equal(state.builds,1);
  assert.deepEqual(state.records,[{passId:'direct',status:'ready',assemblyMs:23}]);
});

test('graph assembly retains falsey failure and does not publish or cache it', () => {
  const state = graphFixture(); state.setFail(true);
  try { state.query('direct'); assert.fail('graph failure was swallowed'); }
  catch(error) { assert.equal(error,null); }
  assert.equal(state.cache.direct,undefined);
  state.setFail(false);
  assert.equal(state.query('direct'),state.graph);
  assert.equal(state.builds,2);
  assert.deepEqual(state.records,[{passId:'direct',status:'failed',assemblyMs:23},
    {passId:'direct',status:'ready',assemblyMs:23}]);
});
