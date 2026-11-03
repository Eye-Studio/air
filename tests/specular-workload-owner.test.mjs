import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(options = {}) {
  const timers = new Map(), events = [], buffers = [];
  let nextTimer = 0, allocations = 0, activePass = false;
  const context = { window: {}, GPUShaderStage: { COMPUTE: 4 }, GPUMapMode: { READ: 1 },
    GPUBufferUsage: { STORAGE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../rhi/webgpu-specular-workload.js', import.meta.url), 'utf8'), context);
  const api = context.window.EngineSpecularWorkload;
  function fail(where) { if (options.fail === where) throw Error(`injected ${where}`); }
  const device = {
    createShaderModule(descriptor) {
      fail('module'); events.push(['module', descriptor]);
      return { async getCompilationInfo() {
        fail('compilation');
        if (options.compilationGate) await options.compilationGate.promise;
        return { messages: options.messages ?? [] };
      } };
    },
    createBindGroupLayout(descriptor) { fail('layout'); events.push(['layout', descriptor]); return descriptor; },
    createPipelineLayout(descriptor) { fail('pipelineLayout'); return descriptor; },
    async createComputePipelineAsync(descriptor) {
      fail('pipeline'); events.push(['pipeline', descriptor]);
      if (options.pipelineGate) await options.pipelineGate.promise;
      return { diagnosticPipeline: true };
    },
    createBuffer(descriptor) {
      allocations++;
      fail(allocations === 1 ? 'counts' : 'read');
      const pending = deferred();
      let mapping = false, mapped = false;
      const buffer = { descriptor, destroys: 0, unmaps: 0, maps: 0,
        data: new Uint32Array(24),
        mapAsync(mode) {
          buffer.maps++; mapping = true; events.push(['map', mode]);
          return pending.promise.then(() => { mapping = false; mapped = true; });
        },
        getMappedRange() {
          assert.equal(mapped, true, 'only mapped data can be read');
          events.push(['range']); return buffer.data.buffer;
        },
        unmap() {
          buffer.unmaps++; events.push(['unmap']); mapped = false;
          if (mapping) { mapping = false; pending.reject(Error('mapping cancelled')); }
        },
        destroy() { buffer.destroys++; events.push(['destroy', allocations]); },
        resolveMap() { pending.resolve(); }, rejectMap(error) { pending.reject(error); },
      };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(descriptor) { fail('group'); events.push(['group', descriptor]); return descriptor; },
  };
  const encoder = {
    clearBuffer(buffer) { fail('clear'); events.push(['clear', buffer]); },
    beginComputePass(descriptor) {
      fail('beginPass'); assert.equal(activePass, false); activePass = true;
      events.push(['beginPass', descriptor]);
      return {
        setPipeline(pipeline) { fail('setPipeline'); events.push(['setPipeline', pipeline]); },
        setBindGroup(index, group, offsets) { fail('setBindGroup'); events.push(['bind', index, group, Array.from(offsets)]); },
        dispatchWorkgroups(...dimensions) { fail('dispatch'); events.push(['dispatch', ...dimensions]); },
        end() { assert.equal(activePass, true); activePass = false; events.push(['endPass']); },
      };
    },
    copyBufferToBuffer(...args) { fail('copy'); assert.equal(activePass, false); events.push(['copy', ...args]); },
  };
  return { api, device, encoder, buffers, events, timers,
    create: () => api.create({ device, source: 'diagnostic source' }),
    expire() {
      assert.equal(timers.size, 1);
      const [id, timer] = timers.entries().next().value;
      assert.equal(timer.delay, 10000);
      timers.delete(id); timer.callback();
    },
  };
}

function counters(api) {
  const record = Object.fromEntries(Array.from(api.names, name => [name, 0]));
  Object.assign(record, { pixels: 129, specular: 100, applied: 80, inactive: 20,
    primaryCharacter: 10, primaryBody: 30, primarySphere: 20, primaryOther: 20,
    sky: 50, geometry: 30, secondaryCharacter: 5, secondaryBody: 10,
    secondarySphere: 5, secondaryOther: 10, unshaded: 7, emissive: 2,
    mirror: 10, glossy: 20, rough: 50,
    skyFromCharacter: 5, skyFromBody: 20, skyFromSphere: 10, skyFromOther: 15 });
  return Uint32Array.from(api.names, name => record[name]);
}
const metadata = () => ({ width: 129, height: 1, viewSlot: 2 });
function tile(f, overrides = {}) {
  return { encoder: f.encoder, scratch: { scratch: true }, parameters: { parameters: true },
    parameterOffset: 256, recordStride: 384, slot: 2, tile: { width: 65, height: 1 }, ...overrides };
}
async function armed(f) {
  const owner = await f.create();
  const request = owner.request();
  request.catch(() => {});
  return { owner, request };
}
async function submitted(f) {
  const result = await armed(f);
  const observe = result.owner.begin(f.encoder, metadata());
  observe(tile(f));
  observe(tile(f, { parameterOffset: 512, tile: { width: 64, height: 1 } }));
  result.owner.finish(f.encoder);
  f.buffers[1].data.set(counters(f.api));
  result.owner.afterSubmit(f.encoder);
  return result;
}

test('source builder accepts only dry 384-byte compact tile ABI and copies required structs', () => {
  const { api } = fixture();
  const graph = { manifest: { bytesPerPixel: 384, recordType: 'SpecularCompactPixel', primaryWater: false, tileABI: true },
    files: { 'specular-prepare.wgsl': ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']
      .map(name => `struct ${name} { marker:f32, }`).join('\n') } };
  const source = api.buildSource(graph);
  for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']) {
    assert.ok(source.includes(`struct ${name} { marker:f32, }`));
  }
  assert.match(source, /var<storage,read> records/);
  assert.match(source, /@workgroup_size\(64\)/);
  assert.match(source, /i>=tile.extent.x\*tile.extent.y/);
  for (const change of [{ bytesPerPixel: 383 }, { recordType: 'Other' }, { primaryWater: true }, { tileABI: false }]) {
    assert.throws(() => api.buildSource({ ...graph, manifest: { ...graph.manifest, ...change } }), /Dry compact/);
  }
  assert.throws(() => api.buildSource({ ...graph, files: { 'specular-prepare.wgsl': '' } }), /ABI missing Hit/);
});

test('creation is explicit and buffers are lazy until compilation and pipeline succeed', async () => {
  const compilationGate = deferred(), pipelineGate = deferred();
  const f = fixture({ compilationGate, pipelineGate });
  assert.equal(f.events.length, 0);
  const creating = f.create();
  assert.equal(f.buffers.length, 0);
  compilationGate.resolve(); await flush();
  assert.equal(f.buffers.length, 0);
  pipelineGate.resolve();
  const owner = await creating;
  assert.equal(f.buffers.length, 2);
  assert.deepEqual(f.buffers.map(b => b.descriptor.size), [96, 96]);
  assert.deepEqual(f.buffers.map(b => b.descriptor.usage), [7, 12]);
  assert.equal(owner.isArmed(), false); assert.equal(owner.isBusy(), false);
  await owner.close();
});

for (const fail of ['module', 'compilation', 'layout', 'pipelineLayout', 'pipeline', 'counts', 'read']) {
  test(`creation failure at ${fail} rolls back owned buffers`, async () => {
    const f = fixture({ fail });
    await assert.rejects(f.create(), new RegExp(`injected ${fail}`));
    assert.equal(f.buffers.length, fail === 'read' ? 1 : 0);
    for (const buffer of f.buffers) assert.equal(buffer.destroys, 1);
    assert.equal(f.timers.size, 0);
  });
}

test('shader compilation errors prevent pipeline and buffer creation', async () => {
  const f = fixture({ messages: [{ type: 'error', message: 'bad shader' }] });
  await assert.rejects(f.create(), /bad shader/);
  assert.equal(f.buffers.length, 0);
  assert.equal(f.events.some(e => e[0] === 'pipeline'), false);
});

test('one request at a time, fake arm deadline, and recovery after timeout', async () => {
  const f = fixture();
  const { owner, request } = await armed(f);
  assert.equal(owner.isArmed(), true); assert.equal(owner.isBusy(), true);
  await assert.rejects(owner.request(), /unavailable or busy/);
  assert.equal(f.timers.size, 1);
  f.expire();
  await assert.rejects(request, /No eligible frame/);
  assert.equal(owner.isArmed(), false); assert.equal(owner.isBusy(), false);
  const retry = owner.request();
  owner.abort(); await assert.rejects(retry, /aborted/);
  assert.equal(f.timers.size, 0);
  await owner.close();
});

test('tile encoding clears then dispatches each tile, copies on finish, maps only afterSubmit', async () => {
  const f = fixture();
  const { owner, request } = await armed(f);
  assert.throws(() => owner.begin(f.encoder, metadata()).call(null, tile(f, { recordStride: 383 })), /owner mismatch/);
  assert.equal(owner.isArmed(), false);
  assert.throws(() => owner.begin(f.encoder, metadata()), /not armed/);
  owner.abort(); await assert.rejects(request, /aborted/);
  const next = owner.request(); next.catch(() => {});
  const observe = owner.begin(f.encoder, metadata());
  assert.equal(f.timers.size, 0);
  for (const overrides of [{ recordStride: 768 }, { slot: 1 }, { encoder: {} }]) {
    assert.throws(() => observe(tile(f, overrides)), /owner mismatch/);
  }
  observe(tile(f)); observe(tile(f, { parameterOffset: 512, tile: { width: 64, height: 1 } }));
  assert.deepEqual(f.events.filter(e => e[0] === 'dispatch'), [['dispatch', 2], ['dispatch', 1]]);
  const groups = f.events.filter(e => e[0] === 'group');
  assert.equal(groups.length, 2);
  assert.equal(groups[0][1].entries[0].resource.buffer.scratch, true);
  assert.equal(groups[0][1].entries[1].resource.buffer, f.buffers[0]);
  assert.equal(groups[0][1].entries[2].resource.size, 16);
  assert.deepEqual(f.events.filter(e => e[0] === 'bind').map(e => e[3]), [[256], [512]]);
  owner.finish({}); owner.afterSubmit(f.encoder); await flush();
  assert.equal(f.buffers[1].maps, 0);
  owner.finish(f.encoder);
  assert.deepEqual(f.events.filter(e => e[0] === 'copy'), [['copy', f.buffers[0], 0, f.buffers[1], 0, 96]]);
  await flush(); assert.equal(f.buffers[1].maps, 0);
  owner.afterSubmit({}); await flush(); assert.equal(f.buffers[1].maps, 0);
  f.buffers[1].data.set(counters(f.api));
  owner.afterSubmit(f.encoder); owner.afterSubmit(f.encoder); await flush();
  assert.equal(f.buffers[1].maps, 1);
  await assert.rejects(owner.request(), /unavailable or busy/);
  assert.deepEqual(f.events.filter(e => ['clear', 'beginPass', 'endPass', 'copy', 'map'].includes(e[0])).map(e => e[0]),
    ['clear', 'clear', 'beginPass', 'endPass', 'beginPass', 'endPass', 'copy', 'map']);
  f.buffers[1].resolveMap();
  const result = await next; await flush();
  assert.equal(result.tiles, 2); assert.equal(result.metadata.viewSlot, 2);
  assert.equal(result.counters.pixels, 129); assert.equal(result.counters.skyFromBody, 20);
  assert.match(result.scope, /NOT a frame-time measurement/);
  assert.equal(f.buffers[1].unmaps, 1);
  assert.equal(owner.isBusy(), false); assert.equal(f.timers.size, 0);
  await owner.close();
});

test('finishing without tiles rejects and never copies or maps', async () => {
  const f = fixture(); const { owner, request } = await armed(f);
  owner.begin(f.encoder, metadata()); owner.finish(f.encoder); owner.afterSubmit(f.encoder);
  await assert.rejects(request, /No Specular tiles/);
  assert.equal(f.events.some(e => e[0] === 'copy' || e[0] === 'map'), false);
  assert.equal(owner.isBusy(), false); await owner.close();
});

for (const fail of ['setPipeline', 'setBindGroup', 'dispatch']) {
  test(`tile ${fail} error still ends its pass; caller abort releases request`, async () => {
    const f = fixture({ fail }); const { owner, request } = await armed(f);
    const observe = owner.begin(f.encoder, metadata());
    assert.throws(() => observe(tile(f)), new RegExp(`injected ${fail}`));
    assert.equal(f.events.filter(e => e[0] === 'endPass').length, 1);
    owner.abort(Error('encoding failed')); await assert.rejects(request, /encoding failed/);
    assert.equal(f.timers.size, 0); await owner.close();
  });
}

test('decode names every counter and rejects each coverage partition mismatch', () => {
  const { api } = fixture(); const good = counters(api);
  const decoded = api.decode(good, 129);
  assert.deepEqual(Object.keys(decoded), Array.from(api.names));
  assert.equal(decoded.unshaded, 7); assert.equal(decoded.emissive, 2);
  assert.throws(() => api.decode(good.slice(1), 129), /size mismatch/);
  assert.throws(() => api.decode(good, 128), /coverage/);
  for (const name of ['pixels', 'specular', 'applied', 'inactive', 'primaryBody', 'geometry',
    'secondaryOther', 'mirror', 'skyFromBody', 'invalid']) {
    const bad = good.slice(); bad[api.names.indexOf(name)]++;
    assert.throws(() => api.decode(bad, 129), /coverage/, name);
  }
});

for (const mode of ['map-error', 'coverage', 'deadline']) {
  test(`readback ${mode} rejects and releases busy state`, async () => {
    const f = fixture(); const { owner, request } = await submitted(f); await flush();
    if (mode === 'map-error') f.buffers[1].rejectMap(Error('map failed'));
    if (mode === 'coverage') { f.buffers[1].data[0] = 0; f.buffers[1].resolveMap(); }
    if (mode === 'deadline') f.expire();
    await assert.rejects(request, mode === 'map-error' ? /map failed/ : mode === 'coverage' ? /coverage/ : /deadline/);
    await flush(); assert.equal(owner.isBusy(), false); assert.equal(f.timers.size, 0);
    await owner.close();
  });
}

test('abort during pending map cancels mapping and releases busy state', async () => {
  const f = fixture(); const { owner, request } = await submitted(f); await flush();
  owner.abort(); await assert.rejects(request, /aborted/); await flush();
  const busy = owner.isBusy(), unmaps = f.buffers[1].unmaps;
  // Drain even on a failing assertion so no synthetic mapping is left pending.
  f.buffers[1].resolveMap(); await flush(); await owner.close();
  assert.ok(unmaps > 0, 'abort must cancel the in-flight map, not just remove its deadline');
  assert.equal(busy, false, 'aborted readback must not leave the owner permanently busy');
});

test('close during pending map cancels it, destroys once, and is idempotent', async () => {
  const f = fixture(); const { owner, request } = await submitted(f); await flush();
  const closing = owner.close();
  assert.equal(owner.close(), closing);
  await assert.rejects(request, /owner closed/); await closing;
  assert.deepEqual(f.buffers.map(b => b.destroys), [1, 1]);
  assert.equal(f.events.some(e => e[0] === 'range'), false);
  assert.equal(f.timers.size, 0); assert.equal(owner.isBusy(), false);
  await assert.rejects(owner.request(), /unavailable/);
  assert.throws(() => owner.begin(f.encoder, metadata()), /not armed/);
});

test('close before deferred map starts must not initiate a new map after retirement', async () => {
  const f = fixture(); const { owner, request } = await armed(f);
  owner.begin(f.encoder, metadata())(tile(f)); owner.finish(f.encoder);
  owner.afterSubmit(f.encoder);
  const closing = owner.close();
  await assert.rejects(request, /owner closed/); await flush();
  const maps = f.buffers[1].maps;
  f.buffers[1].resolveMap(); await flush(); await closing;
  assert.equal(maps, 0, 'queued mapAsync must be guarded against close before its microtask');
  assert.deepEqual(f.buffers.map(b => b.destroys), [1, 1]);
});
