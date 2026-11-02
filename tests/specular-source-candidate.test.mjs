import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {specializeSinglePointReliefSource} from '../shaders/webgpu/single-point-relief-source.mjs';
import {createSpecularSourceCandidate} from '../rhi/specular-source-candidate.mjs';

const loaded = await loadRayTransport('specular');
const functionRange = loaded.window.EngineWgslModuleSelector.functionRange;
const code = specializeSinglePointReliefSource(loaded.ray.createGlobalReliefWGSL(), functionRange);
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return {promise, resolve};
};

function fixture() {
  const calls = [], statuses = [], resources = [], listeners = new Map();
  const counts = {modules: 0, pipelines: 0, allocations: 0, maps: 0, passes: 0, copies: 0};
  const original = {getBindGroupLayout: n => ({original: n})};
  const untouched = {};
  const bank = {solar: original, compose: untouched};
  const sources = new Map([[original, {code, entryPoint: 'main'}],
    [untouched, {code: 'fn noRelief() {}', entryPoint: 'main'}]]);
  const device = {
    pushErrorScope() {}, popErrorScope: async () => null,
    createShaderModule() {
      counts.modules++;
      return {getCompilationInfo: async () => ({messages: []})};
    },
    createPipelineLayout: options => options,
    async createComputePipelineAsync(options) {
      counts.pipelines++;
      return {candidate: options.label};
    },
    createBindGroupLayout: options => options,
    createBindGroup(options) { counts.allocations++; return options; },
    createTexture() {
      counts.allocations++;
      const r = {destroyed: 0, createView: () => ({}), destroy() { this.destroyed++; }};
      resources.push(r); return r;
    },
    createBuffer({size}) {
      counts.allocations++;
      const r = {destroyed: 0, unmapped: 0,
        async mapAsync() { counts.maps++; },
        getMappedRange: () => new Uint16Array(size / 2).fill(0x3c00).buffer,
        unmap() { this.unmapped++; }, destroy() { this.destroyed++; }};
      resources.push(r); return r;
    },
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name); },
    queue: {writeBuffer() {}, onSubmittedWorkDone: async () => {}}
  };
  const encoder = {
    beginComputePass() {
      counts.passes++;
      return {setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {}};
    },
    copyTextureToBuffer() { counts.copies++; }
  };
  const context = {pipelines: bank, options: {stages: [{id: 'solar'}, {id: 'compose'}]},
    owner: {encode: (...args) => calls.push(args)}};
  const target = {targetWidth: 4, targetHeight: 2, fxTempView: {}};
  const args = [encoder, bank, {}, {}, 4, 2, 0, {}];
  const options = {device, context, sources, functionRange, onStatus: s => statuses.push(s)};
  return {calls, statuses, resources, listeners, counts, original, untouched, bank, sources,
    device, encoder, context, target, args, options};
}

test('full mode preserves original arguments; steady modes allocate no GPU resources or readbacks', async () => {
  const f = fixture(), owner = await createSpecularSourceCandidate(f.options);
  const before = {...f.counts};
  for (let i = 0; i < 8; i++) owner.encode(f.encoder, f.args, f.target);
  assert.equal(f.calls.length, 8);
  assert.deepEqual(owner.getStatus().sourceFrames,{original:8,candidate:0,fallback:0,comparison:0});
  for (const call of f.calls) assert.deepEqual(call, f.args);
  assert.equal(f.context.pipelines, f.bank);
  assert.equal(f.bank.solar, f.original);
  assert.equal(owner.setMode('candidate'), true);
  f.calls.length = 0;
  for (let i = 0; i < 8; i++) owner.encode(f.encoder, f.args, f.target);
  assert.equal(f.calls.length, 8, 'one transport encode per candidate frame');
  assert.deepEqual(owner.getStatus().sourceFrames,{original:0,candidate:8,fallback:0,comparison:0});
  for (const call of f.calls) {
    assert.notEqual(call[1], f.bank);
    assert.notEqual(call[1].solar, f.original);
    assert.equal(call[1].compose, f.untouched);
    for (const i of [0, 2, 3, 4, 5, 6, 7]) assert.equal(call[i], f.args[i]);
  }
  assert.deepEqual(f.counts, before);
  await owner.afterSubmit();
  assert.deepEqual(f.counts, before);
  await owner.dispose();
});

test('successful HDR report stays visible until explicit mode change rather than periodic frame status',async()=>{
  const f=fixture(),owner=await createSpecularSourceCandidate(f.options);
  owner.requestCompare();owner.encode(f.encoder,f.args,f.target);await owner.afterSubmit();
  const result=f.statuses.at(-1);assert.equal(result.comparison,true);assert.equal(result.pass,true);
  for(let n=0;n<120;n++)owner.encode(f.encoder,f.args,f.target);
  assert.equal(f.statuses.at(-1),result);assert.equal(owner.getStatus().comparison,result);
  owner.setMode('full');owner.encode(f.encoder,f.args,f.target);
  assert.equal(owner.getStatus().comparison,null);assert.equal(f.statuses.at(-1).mode,'full');
  await owner.dispose();
});

test('incompatible source bank, dimensions, slot or tile callbacks fall back without candidate work', async () => {
  const f = fixture(), owner = await createSpecularSourceCandidate(f.options);
  owner.setMode('candidate');
  const inputs = [
    f.args.map((v, i) => i === 1 ? {...f.bank, solar: {}} : v),
    f.args.map((v, i) => i === 4 ? 5 : v),
    f.args.map((v, i) => i === 6 ? 1 : v),
    f.args.map((v, i) => i === 7 ? {afterTile() {}} : v),
    f.args.map((v, i) => i === 7 ? {prepareIndirect() {}} : v)
  ];
  const before = {...f.counts};
  for (const args of inputs) owner.encode(f.encoder, args, f.target);
  assert.equal(f.calls.length, inputs.length);
  assert.deepEqual(owner.getStatus().sourceFrames,{original:0,candidate:0,fallback:5,comparison:0});
  inputs.forEach((args, i) => assert.deepEqual(f.calls[i], args));
  assert.deepEqual(f.counts, before);
  await owner.dispose();
});

test('completed candidate pipelines cache by original identity, not an unrelated source bank', async () => {
  const f = fixture();
  const first = await createSpecularSourceCandidate(f.options);
  first.setMode('candidate'); first.encode(f.encoder, f.args, f.target);
  const pipeline = f.calls.at(-1)[1].solar;
  await first.dispose();
  const compiled = f.counts.pipelines;
  const second = await createSpecularSourceCandidate(f.options);
  second.setMode('candidate'); second.encode(f.encoder, f.args, f.target);
  assert.equal(f.calls.at(-1)[1].solar, pipeline);
  assert.ok(f.statuses.some(s => s.ready === 'solar' && s.cached));
  assert.equal(f.counts.pipelines, compiled + 1, 'only diagnostic copy recompiles');
  await second.dispose();
});

test('abort during compilation rejects without publishing or caching the aborted pipeline', async () => {
  const f = fixture(), abort = new AbortController(), started = deferred(), gate = deferred();
  const compile = f.device.createComputePipelineAsync;
  f.device.createComputePipelineAsync = async options => {
    started.resolve(); await gate.promise; return compile(options);
  };
  const pending = createSpecularSourceCandidate({...f.options, signal: abort.signal});
  await started.promise; abort.abort(); gate.resolve();
  await assert.rejects(pending, /cancel|abort/i);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.calls.length, 0);
  assert.equal(f.statuses.some(s => s.ready), false);
  f.device.createComputePipelineAsync = compile;
  const before = f.counts.pipelines;
  const next = await createSpecularSourceCandidate(f.options);
  assert.equal(f.counts.pipelines, before + 2, 'aborted candidate was not cached');
  await next.dispose();
});

test('GPU errors latch full fallback, prohibit comparison and detach on idempotent disposal', async () => {
  const f = fixture(), owner = await createSpecularSourceCandidate(f.options);
  owner.setMode('candidate'); owner.requestCompare();
  f.listeners.get('uncapturederror')({error: Error('mock GPU loss')});
  assert.equal(owner.getStatus().ready, false);
  assert.equal(owner.getStatus().mode, 'full');
  assert.equal(owner.setMode('candidate'), false);
  owner.requestCompare();
  const before = {...f.counts};
  owner.encode(f.encoder, f.args, f.target);
  assert.deepEqual(f.calls, [f.args]);
  assert.deepEqual(f.counts, before);
  const disposal = owner.dispose();
  assert.equal(owner.dispose(), disposal);
  await disposal;
  assert.equal(f.listeners.size, 0);
  assert.throws(() => owner.encode(f.encoder, f.args, f.target), /disposed/);
});

test('diagnostic compare is one-shot and dispose retires pending resources after GPU completion', async () => {
  const f = fixture(), owner = await createSpecularSourceCandidate(f.options);
  owner.requestCompare(); owner.encode(f.encoder, f.args, f.target);
  assert.equal(f.calls.length, 2, 'only explicit diagnostic comparison encodes twice');
  assert.equal(f.resources.length, 4);
  assert.equal(f.counts.maps, 0);
  const before = {...f.counts};
  owner.encode(f.encoder, f.args, f.target);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.counts, before);
  const gate = deferred();
  f.device.queue.onSubmittedWorkDone = () => gate.promise;
  const disposing = owner.dispose();
  await Promise.resolve();
  assert.ok(f.resources.every(r => r.destroyed === 0));
  gate.resolve(); await disposing;
  assert.ok(f.resources.every(r => r.destroyed === 1));
  assert.equal(f.counts.maps, 0);
});

test('dispose waits for an in-flight readback and resources retire exactly once', async () => {
  const f = fixture(), owner = await createSpecularSourceCandidate(f.options);
  owner.requestCompare(); owner.encode(f.encoder, f.args, f.target);
  const entered = deferred(), gate = deferred();
  f.resources[1].mapAsync = async () => { entered.resolve(); await gate.promise; };
  const reading = owner.afterSubmit();
  await entered.promise;
  let disposed = false;
  const disposal = owner.dispose().then(() => { disposed = true; });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(disposed, false);
  assert.ok(f.resources.every(r => r.destroyed === 0));
  gate.resolve(); await reading; await disposal;
  assert.ok(f.resources.every(r => r.destroyed === 1));
  assert.ok(f.resources.filter(r => r.unmapped !== undefined).every(r => r.unmapped === 1));
});

test('readback rejection latches failure and destroys all capture resources', async () => {
  const f = fixture(), owner = await createSpecularSourceCandidate(f.options);
  owner.setMode('candidate'); owner.requestCompare(); owner.encode(f.encoder, f.args, f.target);
  f.resources[1].mapAsync = async () => { throw Error('mock map failure'); };
  await assert.rejects(owner.afterSubmit(), /mock map failure/);
  assert.equal(owner.getStatus().ready, false);
  assert.equal(owner.setMode('candidate'), false);
  assert.ok(f.resources.every(r => r.destroyed === 1));
  f.calls.length = 0;
  owner.encode(f.encoder, f.args, f.target);
  assert.deepEqual(f.calls, [f.args]);
  await owner.dispose();
  assert.ok(f.resources.every(r => r.destroyed === 1));
});

test('missing source records and unverified constants fail closed before encoding', async () => {
  for (const mutate of [f => f.sources.delete(f.original),
    f => { f.sources.get(f.original).constants = {OVERRIDE: 1}; }]) {
    const f = fixture(); mutate(f);
    await assert.rejects(createSpecularSourceCandidate(f.options), /source missing|override constants/);
    assert.equal(f.calls.length, 0);
    assert.equal(f.counts.pipelines, 0);
    assert.equal(f.listeners.size, 0);
  }
});

test('abort while compilation info is pending never submits pipeline compilation', async () => {
  const f = fixture(), abort = new AbortController(), entered = deferred(), info = deferred();
  let pushes = 0, pops = 0;
  f.device.pushErrorScope = () => { pushes++; };
  f.device.popErrorScope = async () => { pops++; return null; };
  f.device.createShaderModule = () => {
    f.counts.modules++;
    return {getCompilationInfo() { entered.resolve(); return info.promise; }};
  };
  const pending = createSpecularSourceCandidate({...f.options, signal: abort.signal});
  await entered.promise;
  abort.abort(); info.resolve({messages: []});
  await assert.rejects(pending, /cancel|abort/i);
  assert.equal(f.counts.pipelines, 0);
  assert.equal(pushes, 1);
  assert.equal(pops, 1, 'shader validation scope is collected on cancellation');
  assert.equal(f.statuses.some(s => s.ready), false);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.calls.length, 0);
});

test('pipeline validation scope error rejects a resolved pipeline without caching or publication', async () => {
  const f = fixture();
  let pushes = 0, pops = 0;
  f.device.pushErrorScope = kind => { assert.equal(kind, 'validation'); pushes++; };
  f.device.popErrorScope = async () => {
    pops++;
    return pops === 2 ? {message: 'mock pipeline validation error'} : null;
  };
  await assert.rejects(createSpecularSourceCandidate(f.options), /mock pipeline validation error/);
  assert.equal(f.counts.pipelines, 1);
  assert.equal(pushes, 2);
  assert.equal(pops, 2);
  assert.equal(f.statuses.some(s => s.ready), false);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.calls.length, 0);
  const before = f.counts.pipelines;
  const next = await createSpecularSourceCandidate(f.options);
  assert.equal(f.counts.pipelines, before + 2, 'invalid pipeline was not cached');
  assert.equal(f.statuses.some(s => s.cached), false);
  await next.dispose();
});
