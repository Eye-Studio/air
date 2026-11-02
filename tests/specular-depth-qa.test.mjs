import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameSourceVariant } from './helpers/frame-source-variant.mjs';

const fields = ['fxTempView', 'fxColorView', 'gbufHit0View', 'gbufHit1View',
  'gbufHit2View', 'gbufHit3View', 'litColorView', 'sceneOutView'];
const plan = ['trace', 'direct', 'specular', 'atmosphere', 'output'];
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function fixture(t, { analyzeField } = {}) {
  const lifetime = new AbortController(), statuses = [], events = [], resources = [], maps = [];
  let selected = 'full', fenceGate, mapGate;
  const scratch = { full: {}, candidate: {} };
  const own = value => {
    value.destroyCount = 0;
    value.destroy = () => { value.destroyCount++; };
    resources.push(value);
    return value;
  };
  const device = {
    pushErrorScope() {}, popErrorScope: async () => null,
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createBindGroupLayout: value => value, createPipelineLayout: value => value,
    createComputePipelineAsync: async value => value,
    createBindGroup: value => value,
    createTexture({ format }) {
      const texture = own({ format, data: new Uint8Array(format === 'rgba32float' ? 16 : 8) });
      texture.createView = () => ({ texture });
      return texture;
    },
    createBuffer({ size, usage }) {
      const buffer = own({ data: new ArrayBuffer(size), readback: !!(usage & 1), mapped: false, unmaps: 0,
        async mapAsync() {
          const index = maps.length;
          maps.push(buffer);
          if (mapGate?.index === index) {
            mapGate.entered.resolve();
            await mapGate.release.promise;
          }
          assert.equal(buffer.destroyCount, 0, 'readback must survive its pending map');
          buffer.mapped = true;
        },
        getMappedRange() { assert.equal(buffer.mapped, true); return buffer.data; },
        unmap() { buffer.mapped = false; buffer.unmaps++; },
      });
      return buffer;
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        new Uint8Array(buffer.data).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
      },
      writeTexture({ texture }, data) {
        texture.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      },
      async onSubmittedWorkDone() {
        if (fenceGate) { fenceGate.entered.resolve(); await fenceGate.release.promise; }
      },
    },
  };
  const encoder = {
    beginComputePass() {
      let pipeline, group;
      return {
        setPipeline(value) { pipeline = value; },
        setBindGroup(index, value) { assert.equal(index, 0); group = value; },
        dispatchWorkgroups(x, y) {
          assert.deepEqual([x, y], [1, 1]);
          if (pipeline.compute.entryPoint === 'clearCurrent') {
            const poison = new Uint32Array(group.entries[0].resource.buffer.data)[0];
            for (const entry of group.entries.slice(1)) {
              const texture = entry.resource.texture;
              if (texture.format === 'rgba32float') new Uint32Array(texture.data.buffer).fill(poison);
              else new Uint16Array(texture.data.buffer).fill(0x7e11);
            }
          } else {
            assert.equal(pipeline.compute.entryPoint, 'copyField');
            group.entries[1].resource.texture.data.set(group.entries[0].resource.texture.data);
          }
        }, end() {},
      };
    },
    copyTextureToBuffer({ texture }, { buffer }) { new Uint8Array(buffer.data).set(texture.data); },
  };
  const views = Object.fromEntries(fields.map(key => [key,
    device.createTexture({ format: key === 'gbufHit0View' ? 'rgba32float' : 'rgba16float' }).createView()]));
  const pipelines = Object.fromEntries(['trace', 'directPrepare', 'specularLighting',
    'specularSolarLighting', 'atmosphere', 'output'].map(id => [id, {}]));
  const sources = new Map(Object.values(pipelines).map(pipeline => [pipeline,
    { code: 'fn globalReliefTraceSample() {}', entryPoint: 'main' }]));
  const owner = { pipelines, getDispatchPlan: () => ({ passes: plan }) };
  const hook = {
    owner: { state: { targetWidth: 1, targetHeight: 1 }, getProBufferViews: () => views },
    handler: null, lastWorldArgs: [null, owner, null, null, {}],
    invoke(args) {
      events.push({ type: 'invoke', selected, scratch: scratch[selected], owner: args[1] });
      // Both dispatch owners execute the same deterministic mock world producers.
      for (const view of Object.values(views)) {
        const texture = view.texture;
        if (texture.format === 'rgba32float') new Float32Array(texture.data.buffer).fill(1);
        else new Uint16Array(texture.data.buffer).fill(0x3c00);
      }
      return 'encoded';
    },
  };
  const api = await createFrameSourceVariant({ device, context: { pipelines }, sources,
    transform: code => code, frameHook: hook, signal: lifetime.signal,
    analyzeField: value => analyzeField?.(value, lifetime), onStatus: value => statuses.push(value),
    selectDispatchMode: value => { selected = value; events.push({ type: 'select', selected }); },
  });
  t.after(() => api.dispose());
  return { api, owner, hook, lifetime, statuses, events, resources, maps, scratch,
    dispatch: (options = {}, bank = owner) => hook.handler([encoder, bank, null, null, options]),
    holdFence() { fenceGate = { entered: deferred(), release: deferred() }; return fenceGate; },
    holdMap(index) { mapGate = { index, entered: deferred(), release: deferred() }; return mapGate; },
  };
}

test('candidate selection resets to full before incompatible domain, bank or plan fallback', async t => {
  const f = await fixture(t);
  for (const [options, owner] of [[{ viewWidth: 2 }, f.owner],
    [{}, { ...f.owner, pipelines: { ...f.owner.pipelines } }],
    [{}, { ...f.owner, getDispatchPlan: () => ({ passes: [...plan, 'glossy'] }) }]]) {
    assert.equal(f.api.setMode('candidate'), true);
    assert.equal(f.dispatch(), 'encoded');
    const candidate = f.events.at(-1);
    assert.equal(candidate.selected, 'candidate');
    assert.equal(candidate.scratch, f.scratch.candidate);
    for (const [id, pipeline] of Object.entries(f.owner.pipelines)) assert.equal(candidate.owner.pipelines[id], pipeline);
    const start = f.events.length;
    assert.equal(f.dispatch(options, owner), 'encoded');
    assert.deepEqual(f.events.slice(start).map(e => [e.type, e.selected]), [['select', 'full'], ['invoke', 'full']]);
    assert.equal(f.events.at(-1).owner, owner);
    assert.equal(f.events.at(-1).scratch, f.scratch.full);
    assert.equal(f.api.getStatus().sourceFrames.fallback, 1);
  }
});

test('live eight-field controls publish, but cancellation at the queue fence suppresses late publication', async t => {
  const f = await fixture(t);
  for (const kind of ['control', 'candidate']) {
    f.api.requestCompare(kind);
    const start = f.events.length;
    f.dispatch();
    assert.deepEqual(f.events.slice(start).filter(e => e.type === 'invoke').map(e => e.selected),
      ['full', kind === 'control' ? 'full' : 'candidate']);
    await f.api.afterSubmit();
    const result = f.api.getStatus().comparison;
    assert.equal(result.pass, true);
    assert.equal(result.kind, kind);
    assert.equal(result.fields.length, 8);
    assert.equal(result.differences, 0);
    assert.equal(result.invalid, 0);
  }
  f.api.requestCompare(); f.dispatch();
  const gate = f.holdFence(), start = f.statuses.length, maps = f.maps.length;
  const task = f.api.afterSubmit();
  await gate.entered.promise;
  f.lifetime.abort();
  assert.equal(f.api.setMode('candidate'), false);
  gate.release.resolve(); await task;
  assert.equal(f.maps.length, maps, 'cancelled fence must not start mapping');
  assert.equal(f.api.getStatus().comparison, null);
  assert.equal(f.statuses.slice(start).some(s => s.comparison), false);
  assert.ok(f.resources.filter(r => 'mapped' in r).every(r => r.destroyCount === 1 && !r.mapped));
});

test('disposal during first or last mapping waits, retires resources once and never publishes', async t => {
  for (const index of [0, 15]) {
    const f = await fixture(t), gate = f.holdMap(index);
    f.api.requestCompare(); f.dispatch();
    const start = f.statuses.length, task = f.api.afterSubmit();
    await gate.entered.promise;
    const disposal = f.api.dispose();
    assert.equal(f.api.dispose(), disposal);
    assert.equal(f.hook.handler, null);
    assert.equal(f.api.setMode('candidate'), false);
    assert.equal(f.events.at(-1).selected, 'full');
    assert.ok(f.resources.filter(r => 'mapped' in r).every(r => r.destroyCount === 0));
    gate.release.resolve(); await task; await disposal;
    assert.equal(f.api.getStatus().comparison, null);
    assert.equal(f.statuses.slice(start).some(s => s.comparison), false);
    assert.ok(f.resources.filter(r => 'mapped' in r).every(r =>
      r.destroyCount === 1 && !r.mapped && r.unmaps === (r.readback ? 1 : 0)));
    assert.ok(f.resources.filter(r => r.format).slice(8).every(r => r.destroyCount === 1));
  }
});

test('cancellation from final field analysis fences acceptance immediately before publication', async t => {
  let analyzed = 0;
  const f = await fixture(t, { analyzeField(field, lifetime) {
    analyzed++;
    if (field.name === 'scene') lifetime.abort();
    return { pass: true };
  } });
  f.api.requestCompare(); f.dispatch();
  const start = f.statuses.length;
  await f.api.afterSubmit();
  assert.equal(analyzed, 8);
  assert.equal(f.maps.length, 16);
  assert.equal(f.api.getStatus().comparison, null);
  assert.equal(f.statuses.slice(start).some(s => s.comparison), false);
  assert.equal(f.api.setMode('candidate'), false);
  assert.ok(f.resources.filter(r => 'mapped' in r).every(r => r.destroyCount === 1 && !r.mapped));
});
