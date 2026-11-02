import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load(search, transform = source => source) {
  const context = { window: {}, URLSearchParams, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  if (search !== undefined) context.location = { search };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js']) {
    const source = readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8');
    vm.runInContext(file === 'webgpu-glass-transport.js' ? transform(source) : source, context);
  }
  return context;
}

function planFor(w, h) {
  const ctx = { window: {}, URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('../rhi/glass-transport-plan.js', import.meta.url), 'utf8'), ctx);
  return ctx.window.EngineGlassTransportPlan.createPlan({
    viewWidth: w, viewHeight: h, targetWidth: 257, targetHeight: 129, recordStride: 816, limits: {},
  });
}

function device() {
  return {
    limits: {},
    createBuffer(d) {
      const data = new ArrayBuffer(d.mappedAtCreation ? d.size : 0);
      return { getMappedRange() { return data; }, unmap() {}, destroy() {} };
    },
    createBindGroup(d) { return d; },
  };
}

function fakeEncoder() {
  const calls = [];
  const effective = [];
  let pipeline = null, groups = [null, null, null], offsets = [null, null, null], open = false;
  const pass = {
    setPipeline(p) { calls.push(['setPipeline', p]); pipeline = p; },
    setBindGroup(i, group, dyn) {
      calls.push(dyn ? ['setBindGroup', i, group, dyn.slice()] : ['setBindGroup', i, group]);
      groups[i] = group; offsets[i] = dyn ? dyn[0] : null;
    },
    dispatchWorkgroups(...size) {
      calls.push(['dispatch', ...size]);
      effective.push({ pipeline, g0: groups[0], g1: groups[1], g2: groups[2], offset: offsets[2], size });
    },
    end() { calls.push(['end']); open = false; },
  };
  return {
    calls, effective,
    beginComputePass(d) {
      assert.equal(open, false);
      open = true; calls.push(['begin', d.label]);
      pipeline = null; groups = [null, null, null]; offsets = [null, null, null];
      return pass;
    },
  };
}

function oracle(plan, stages, pipelines, scene, effects, groups) {
  return Array.from(plan.tiles).flatMap(tile => stages.map(stage => ({
    pipeline: pipelines[stage.id], g0: scene, g1: effects,
    g2: groups[stage.readonly ? 'read' : 'write'], offset: tile.dynamicOffset,
    size: [tile.workgroupsX, tile.workgroupsY, stage.workgroupsZ ?? 1],
  })));
}

function groupsFrom(calls) {
  const g2 = calls.filter(c => c[0] === 'setBindGroup' && c[1] === 2);
  return {
    write: g2.find(c => c[2].layout === 'write')[2],
    read: g2.find(c => c[2].layout === 'read')[2],
  };
}

test('one stage override preserves tile offsets and restores canonical bindings on every other stage', () => {
  for (const search of ['', '?framePerf=1&gpuPassPerf=1&gpuStagePerf=specular']) {
    const stages = [{ id: 'prepare' }, { id: 'specularSolarLighting' }, { id: 'compose', readonly: true }];
    const api = load(search).window.EngineWebGPUGlassTransport;
    const transport = api.createWebGPUTransport({ device: device(), layouts: { write: 'write', read: 'read' },
      recordStride: 816, targetWidth: 257, targetHeight: 129, stages, label: 'specular' });
    const pipelines = Object.fromEntries(stages.map(stage => [stage.id, stage.id]));
    const replacement = { layout: 'sky' }; let calls = 0;
    const override = { pipeline: 'skySolar', group2(view) {
      assert.ok(view.scratch); assert.ok(view.parameters); calls++; return replacement;
    } };
    const encoder = fakeEncoder();
    transport.encode(encoder, pipelines, 'scene', 'effects', 257, 129, 0,
      { stageOverrides: { specularSolarLighting: override } });
    const plan = planFor(257, 129);
    assert.equal(calls, plan.tiles.length);
    for (const [i, tile] of plan.tiles.entries()) {
      const [prepare, solar, compose] = encoder.effective.slice(i * 3, i * 3 + 3);
      assert.equal(prepare.pipeline, 'prepare'); assert.equal(prepare.g2.layout, 'write');
      assert.equal(solar.pipeline, 'skySolar'); assert.equal(solar.g2, replacement);
      assert.equal(compose.pipeline, 'compose'); assert.equal(compose.g2.layout, 'read');
      for (const record of [prepare, solar, compose]) {
        assert.equal(record.g0, 'scene'); assert.equal(record.g1, 'effects'); assert.equal(record.offset, tile.dynamicOffset);
      }
    }
    assert.throws(() => transport.encode(fakeEncoder(), pipelines, 's', 'e', 257, 129, 0,
      { stageOverrides: { unknown: override } }), /Unknown transport/);
    transport.dispose();
  }
});

test('grouped encode: effective bindings match oracle; fewer binds; second encode rebases', () => {
  const stages = [
    { id: 'W1', readonly: false, workgroupsZ: 1 },
    { id: 'W2', readonly: false, workgroupsZ: 2 },
    { id: 'R', readonly: true, workgroupsZ: 1 },
  ];
  const api = load('').window.EngineWebGPUGlassTransport;
  const transport = api.createWebGPUTransport({
    device: device(), layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'bind',
  });
  const pipelines = Object.fromEntries(stages.map(s => [s.id, s.id]));

  function capture(scene, effects, w, h, slot) {
    const encoder = fakeEncoder();
    transport.encode(encoder, pipelines, scene, effects, w, h, slot);
    const groups = groupsFrom(encoder.calls);
    const expected = oracle(planFor(w, h), stages, pipelines, scene, effects, groups);
    assert.deepEqual(encoder.effective, expected);
    const binds = encoder.calls.filter(c => c[0] === 'setBindGroup');
    assert.ok(binds.length < expected.length * 3);
    assert.equal(encoder.calls.filter(c => c[0] === 'setPipeline').length, expected.length);
    assert.equal(binds.filter(c => c[1] === 0).length, 1);
    assert.equal(binds.filter(c => c[1] === 1).length, 1);
    assert.equal(binds.filter(c => c[1] === 2).length, planFor(w, h).tiles.length * 2);
    assert.equal(encoder.calls.filter(c => c[0] === 'begin').length, 1);
    return encoder;
  }

  capture('sceneA', 'fxA', 257, 129, 0);
  const second = capture('sceneB', 'fxB', 200, 100, 1);
  assert.equal(second.calls.filter(c => c[0] === 'setBindGroup' && c[1] === 0)[0][2], 'sceneB');
  assert.equal(second.calls.filter(c => c[0] === 'setBindGroup' && c[1] === 1)[0][2], 'fxB');
  transport.dispose();
});

test('diagnostic split: every fresh pass binds all groups; effective matches oracle', () => {
  const stages = [
    { id: 'W1', readonly: false, workgroupsZ: 1 },
    { id: 'W2', readonly: false, workgroupsZ: 1 },
    { id: 'R', readonly: true, workgroupsZ: 1 },
  ];
  const api = load('?framePerf=1&gpuPassPerf=1&gpuStagePerf=bind').window.EngineWebGPUGlassTransport;
  const transport = api.createWebGPUTransport({
    device: device(), layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'bind',
  });
  const pipelines = Object.fromEntries(stages.map(s => [s.id, s.id]));
  const encoder = fakeEncoder();
  transport.encode(encoder, pipelines, 'S', 'E', 257, 129, 0);
  const expected = oracle(planFor(257, 129), stages, pipelines, 'S', 'E', groupsFrom(encoder.calls));
  assert.deepEqual(encoder.effective, expected);
  assert.equal(encoder.calls.filter(c => c[0] === 'begin').length, expected.length);
  assert.equal(encoder.calls.filter(c => c[0] === 'setBindGroup').length, expected.length * 3);
  transport.dispose();
});

function allWriteCapture(transform) {
  const stages = [{ id: 'W1' }, { id: 'W2', workgroupsZ: 2 }];
  const api = load('', transform).window.EngineWebGPUGlassTransport;
  const transport = api.createWebGPUTransport({
    device: device(), layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'write-only',
  });
  const encoder = fakeEncoder();
  const pipelines = { W1: 'W1', W2: 'W2' };
  transport.encode(encoder, pipelines, 'S', 'E', 257, 129, 0);
  // Reuse the SAME encoder and view slot after resizing; bindings must start fresh.
  transport.encode(encoder, pipelines, 'S2', 'E2', 200, 100, 0);
  const binds = encoder.calls.filter(c => c[0] === 'setBindGroup' && c[1] === 2);
  const expected = [
    ...oracle(planFor(257, 129), stages, pipelines, 'S', 'E', { write: binds[0][2] }),
    ...oracle(planFor(200, 100), stages, pipelines, 'S2', 'E2', { write: binds.at(-1)[2] }),
  ];
  assert.deepEqual(encoder.effective, expected);
  assert.equal(binds.length, planFor(257, 129).tiles.length + planFor(200, 100).tiles.length);
  transport.dispose();
}

test('offset-only tile transitions and repeated encodes on one encoder preserve effective state', () => {
  allWriteCapture();
  const condition = 'boundGroup2 !== group2 || boundOffset !== offset';
  assert.throws(() => allWriteCapture(source => {
    assert.ok(source.includes(condition));
    return source.replace(condition, 'boundGroup2 !== group2');
  }), assert.AssertionError, 'the oracle must reject an offset-blind cache');
});

test('failed binding attempt cannot leak cached pass state into a fresh encode', () => {
  const stages = [{ id: 'W' }, { id: 'R', readonly: true }];
  const api = load('').window.EngineWebGPUGlassTransport;
  const transport = api.createWebGPUTransport({
    device: device(), layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'recovery',
  });
  const pipelines = { W: 'W', R: 'R' };
  let failedEnded = 0;
  const failed = { beginComputePass() {
    return { setPipeline() {}, setBindGroup(index) {
      if (index === 1) throw new Error('injected binding failure');
    }, end() { failedEnded++; } };
  } };
  assert.throws(() => transport.encode(failed, pipelines, 'old-scene', 'old-effects', 257, 129, 0),
    /injected binding failure/);
  assert.equal(failedEnded, 1);
  const recovered = fakeEncoder();
  transport.encode(recovered, pipelines, 'new-scene', 'new-effects', 257, 129, 0);
  assert.deepEqual(recovered.effective, oracle(planFor(257, 129), stages, pipelines,
    'new-scene', 'new-effects', groupsFrom(recovered.calls)));
  transport.dispose();
});
