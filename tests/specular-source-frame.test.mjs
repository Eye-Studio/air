import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createSpecularSourceCandidate, createFrameComparisonPoisonWGSL} from '../rhi/specular-source-candidate.mjs';

// This is a host/byte-layout model, not shader compilation or GPU evidence.
const fields = [
  ['hdr', 'fxTempView', 16], ['atmosphere', 'fxColorView', 16],
  ['primary', 'gbufHit0View', 32], ['albedo', 'gbufHit1View', 16],
  ['material', 'gbufHit2View', 16],
  ['auxiliary', 'gbufHit3View', 16], ['direct', 'litColorView', 16],
];
const completePlan = ['trace', 'direct', 'specular', 'atmosphere'];
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return {promise, resolve};
};

function fixture() {
  const width = 17, height = 2, calls = [], specCalls = [], statuses = [];
  const resources = [], listeners = new Map(), layouts = [], compiled = [], commands = [], events = [];
  const counts = {textures: 0, buffers: 0, groups: 0, maps: 0, copies: 0, writes: 0};
  const pipeline = id => ({id, getBindGroupLayout(n) {
    const layout = {id, n}; layouts.push(layout); return layout;
  }});
  const bank = {trace: pipeline('trace'), specularExpand: pipeline('specularExpand'), atmosphere: pipeline('atmosphere')};
  const source = groups => groups.map(n => `@group(${n}) @binding(0) var<uniform> value${n}: u32;`).join('\n') +
    '\nfn globalReliefTraceSample() {}\n// ORIGINAL';
  const sources = new Map([
    [bank.trace, {code: source([0, 1]), entryPoint: 'traceMain'}],
    [bank.specularExpand, {code: source([0, 1, 2]), entryPoint: 'specularMain'}],
    [bank.atmosphere, {code: 'fn atmosphere() {}', entryPoint: 'atmosphere'}],
  ]);
  const views = Object.fromEntries(fields.map(([name, key, bits]) => [key, {
    name, bits, data: new Uint8Array(width * height * (bits / 2)),
  }]));
  const device = {
    pushErrorScope() {}, popErrorScope: async () => null,
    createShaderModule: options => ({...options, getCompilationInfo: async () => ({messages: []})}),
    createPipelineLayout: options => options,
    async createComputePipelineAsync(options) { compiled.push(options); return {variant: options.label}; },
    createBindGroupLayout: options => options,
    createBindGroup(options) { counts.groups++; return options; },
    createTexture(options) {
      counts.textures++;
      const texture = {options, data: new Uint8Array(width * height * (options.format === 'rgba32float' ? 16 : 8)),
        destroyed: 0, createView() { return this; }, destroy() { this.destroyed++; }};
      resources.push(texture); return texture;
    },
    createBuffer({size, usage}) {
      counts.buffers++;
      const buffer = {data: new Uint8Array(size), usage, destroyed: 0, unmapped: 0,
        async mapAsync() { counts.maps++; }, getMappedRange() { return this.data.buffer; },
        unmap() { this.unmapped++; }, destroy() { this.destroyed++; }};
      resources.push(buffer); return buffer;
    },
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name, handler) => {
      if (listeners.get(name) === handler) listeners.delete(name);
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        counts.writes++; buffer.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
      },
      writeTexture({texture}, data) {
        counts.writes++; texture.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      },
      onSubmittedWorkDone: async () => {},
    },
  };
  const encoder = {
    beginComputePass() {
      let group, pipeline;
      return {setPipeline(value) { pipeline = value; }, setBindGroup(index, value) { assert.equal(index, 0); group = value; },
        dispatchWorkgroups() {
          if (pipeline.variant === 'point-fusion-diagnostic-poison') {
            const uniform = group.entries[0].resource.buffer;
            commands.push(() => {
              const word = new Uint32Array(uniform.data.buffer)[0];
              events.push(['poison', word]);
              for (const {resource: view} of group.entries.slice(1)) {
                const words = view.bits === 32 ? new Uint32Array(view.data.buffer) : new Uint16Array(view.data.buffer);
                words.fill(view.bits === 32 ? word : word === 0x7fc01111 ? 0x7e11 : 0x7e22);
              }
            });
            return;
          }
          const [from, to] = group.entries.map(entry => entry.resource);
          commands.push(() => { if (!f.omitSnapshotCopy) to.data.set(from.data); });
        }, end() {}};
    },
    copyTextureToBuffer({texture}, {buffer, bytesPerRow}, size) {
      counts.copies++;
      assert.deepEqual(size, [width, height]);
      commands.push(() => {
        if (f.omitReadbackCopy) return;
        const stride = texture.data.length / height;
        for (let y = 0; y < height; y++) {
          buffer.data.set(texture.data.subarray(y * stride, (y + 1) * stride), y * bytesPerRow);
        }
      });
    },
  };
  const owner = {
    pipelines: bank, marker: {},
    getDispatchPlan(options) { assert.equal(this, owner); return {passes: options.plan ?? completePlan}; },
    method() { assert.equal(this, owner); return this.marker; },
  };
  const hook = {owner: {state: {targetWidth: width, targetHeight: height},
    getProBufferViews() { assert.equal(this, hook.owner); return views; }}, handler: null,
    invoke(args) {
      calls.push(args);
      const arm = calls.length - 1, candidate = args[1].pipelines.specularExpand !== bank.specularExpand;
      commands.push(() => {
        events.push(['dispatch', candidate]);
        for (const [name, key, bits] of fields) {
          if (f.skipProducer?.({name, arm, candidate})) continue;
          const words = bits === 32 ? new Uint32Array(views[key].data.buffer) : new Uint16Array(views[key].data.buffer);
          words.fill(bits === 32 ? 0x3f800000 : 0x3c00);
          f.mutateWords?.({name, bits, words, arm, candidate});
        }
      });
      return f.result;
    }};
  const context = {pipelines: bank, options: {stages: [{id: 'specularExpand'}]},
    owner: {encode(...args) { specCalls.push(args); return f.specResult; }}};
  const args = [encoder, owner, {}, {}, {}];
  hook.lastWorldArgs = args;
  const f = {width, height, calls, specCalls, statuses, resources, listeners, layouts, compiled, counts, events,
    device, encoder, owner, hook, bank, sources, context, views, args, result: {}, specResult: {},
    submit() { for (const command of commands.splice(0)) command(); },
    options: {device, context, sources, frameHook: hook, functionRange() { throw Error('unused'); },
      transform: code => code.replace('// ORIGINAL', '// CANDIDATE'), onStatus: value => statuses.push(value)},
  };
  return f;
}

test('active world plan includes trace and transport children absent from Spec stages with original BGL counts', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  assert.deepEqual(candidate.getStatus().sources.map(s => s.id), ['trace', 'specularExpand']);
  assert.deepEqual(f.layouts.map(({id, n}) => [id, n]), [
    ['trace', 0], ['trace', 1], ['specularExpand', 0], ['specularExpand', 1], ['specularExpand', 2],
  ]);
  assert.deepEqual(f.compiled.slice(0, 2).map(p => p.compute.entryPoint), ['traceMain', 'specularMain']);
  assert.deepEqual(f.compiled.slice(0, 2).map(p => p.layout.bindGroupLayouts.length), [2, 3]);
  assert.deepEqual(f.compiled.slice(2).map(p => p.label), [
    'point-fusion-reference-copy', 'point-fusion-reference-copy32', 'point-fusion-diagnostic-poison',
  ]);
  assert.equal(f.compiled.at(-1).compute.module.code, createFrameComparisonPoisonWGSL());
  assert.equal(f.compiled.at(-1).compute.entryPoint, 'clearCurrent');
  assert.equal(f.compiled.at(-1).layout.bindGroupLayouts[0].entries.length, 8);
  assert.equal(typeof f.hook.handler, 'function');
  await candidate.dispose();
});

test('missing sources and override constants in active roles reject before handler attachment', async () => {
  for (const mutate of [
    f => f.sources.delete(f.bank.trace),
    f => f.sources.delete(f.bank.atmosphere),
    f => { f.sources.get(f.bank.trace).constants = {UNVERIFIED: 1}; },
  ]) {
    const f = fixture(); mutate(f);
    await assert.rejects(createSpecularSourceCandidate(f.options), /source missing|override constants/);
    assert.equal(f.hook.handler, null);
    assert.equal(f.listeners.size, 0);
    assert.equal(f.calls.length, 0);
  }
});

test('cached inactive pipelines are neither inspected nor compiled and generic roles match exactly', async () => {
  const f = fixture(), inactive = new Set();
  for (const id of ['glassPrepare', 'glossyExpand', 'indirectExpand', 'traceCached', 'atmosphereCached']) {
    const pipeline = {getBindGroupLayout() { assert.fail('inactive layout inspected: ' + id); }};
    f.bank[id] = pipeline; inactive.add(pipeline);
  }
  const getSource = f.sources.get.bind(f.sources);
  f.sources.get = pipeline => {
    assert.equal(inactive.has(pipeline), false, 'inactive source must not even be requested');
    return getSource(pipeline);
  };
  const candidate = await createSpecularSourceCandidate(f.options);
  assert.deepEqual(candidate.getStatus().sources.map(s => s.id), ['trace', 'specularExpand']);
  assert.deepEqual(f.compiled.filter(p => !p.label.includes('reference') && !p.label.includes('diagnostic')).map(p => p.label),
    ['point-fusion-trace', 'point-fusion-specularExpand']);
  candidate.setMode('candidate'); f.hook.handler(f.args);
  for (const id of ['glassPrepare', 'glossyExpand', 'indirectExpand', 'traceCached', 'atmosphereCached']) {
    assert.equal(f.calls[0][1].pipelines[id], f.bank[id]);
  }
  await candidate.dispose();
});

test('active direct/glass/specular/glossy/indirect roles include their cached transport children only', async () => {
  for (const role of ['direct', 'glass', 'specular', 'glossy', 'indirect']) {
    const f = fixture(), id = role + 'Prepare';
    const pipeline = {getBindGroupLayout: n => ({role, n})};
    f.bank[id] = pipeline;
    f.sources.set(pipeline, {...f.sources.get(f.bank.trace), entryPoint: role + 'Main'});
    f.hook.lastWorldArgs = [...f.args.slice(0, 4), {plan: ['trace', role]}];
    const candidate = await createSpecularSourceCandidate(f.options);
    const expected = role === 'specular' ? ['trace', 'specularExpand', id] : ['trace', id];
    assert.deepEqual(candidate.getStatus().sources.map(s => s.id), expected, role);
    assert.ok(f.compiled.some(p => p.label === 'point-fusion-' + id), role);
    assert.equal(f.compiled.some(p => p.label === 'point-fusion-specularExpand'), role === 'specular');
    await candidate.dispose();
  }
});

test('observes first non-output-only world frame unchanged before starting compilation', async () => {
  const f = fixture(); delete f.hook.lastWorldArgs;
  const callback = () => { assert.fail('observation must not invoke the primary callback'); };
  f.args[4] = {viewWidth: f.width, viewHeight: f.height, viewOffsetX: 0, afterPrimaryTrace: callback};
  const before = {...f.counts}, preparing = createSpecularSourceCandidate(f.options);
  const observer = f.hook.handler;
  assert.equal(typeof observer, 'function');
  assert.ok(f.statuses.some(status => status.waiting === 'next-world-frame'));
  assert.equal(f.compiled.length, 0);
  const output = [...f.args.slice(0, 4), {outputOnly: true}];
  assert.equal(observer(output), f.result);
  assert.equal(f.calls[0], output);
  assert.equal(f.hook.lastWorldArgs, undefined);
  assert.equal(f.hook.handler, observer);
  assert.equal(f.compiled.length, 0);
  assert.equal(observer(f.args), f.result);
  assert.equal(f.calls[1], f.args);
  const snapshot = f.hook.lastWorldArgs;
  assert.notEqual(snapshot, f.args);
  assert.deepEqual(snapshot, [null, f.owner, null, null, {
    viewWidth: f.width, viewHeight: f.height, viewOffsetX: 0, afterPrimaryTrace: undefined,
  }]);
  assert.equal(snapshot[1], f.owner, 'pipeline owner remains available for plan preflight');
  assert.notEqual(snapshot[4], f.args[4], 'snapshot must not retain the original options object');
  for (const index of [0, 2, 3]) {
    assert.equal(snapshot[index], null, 'finished encoder/scene/effects handles are not retained');
    assert.equal(snapshot.includes(f.args[index]), false);
  }
  assert.equal(snapshot[4].afterPrimaryTrace, undefined);
  assert.equal(Object.values(snapshot[4]).includes(callback), false);
  assert.equal(f.args[4].afterPrimaryTrace, callback, 'caller options are not mutated');
  f.args[4].viewWidth = 999;
  assert.equal(snapshot[4].viewWidth, f.width, 'later caller option edits cannot alter snapshot metadata');
  assert.equal(f.hook.handler, null, 'temporary observer detaches synchronously');
  assert.deepEqual(f.counts, before);
  const candidate = await preparing;
  assert.equal(typeof f.hook.handler, 'function');
  assert.notEqual(f.hook.handler, observer);
  assert.deepEqual(candidate.getStatus().sources.map(s => s.id), ['trace', 'specularExpand']);
  assert.equal(f.calls.length, 2, 'preparation never replays the observed world frame');
  await candidate.dispose();
});

test('abort while waiting detaches temporary observer and rejects before compilation', async () => {
  for (const replace of [false, true]) {
    const f = fixture(), abort = new AbortController(); delete f.hook.lastWorldArgs;
    const preparing = createSpecularSourceCandidate({...f.options, signal: abort.signal});
    const observer = f.hook.handler, replacement = () => {};
    assert.equal(typeof observer, 'function');
    if (replace) f.hook.handler = replacement;
    const rejected = assert.rejects(preparing, /stop observation/);
    abort.abort(Error('stop observation'));
    await rejected;
    assert.equal(f.hook.handler, replace ? replacement : null);
    assert.equal(f.compiled.length, 0);
    assert.equal(f.listeners.size, 0);
    assert.equal(f.calls.length, 0);
    assert.equal(f.hook.lastWorldArgs, undefined);
  }
});

test('already-aborted observation never attaches or starts compilation', async () => {
  const f = fixture(), abort = new AbortController(); delete f.hook.lastWorldArgs;
  abort.abort(Error('cancel before observation'));
  await assert.rejects(createSpecularSourceCandidate({...f.options, signal: abort.signal}), /cancel/i);
  assert.equal(f.hook.handler, null);
  assert.equal(f.compiled.length, 0);
  assert.equal(f.calls.length, 0);
});

test('observer dispatch failure propagates to caller and constructor, retiring temporary handler', async () => {
  const f = fixture(); delete f.hook.lastWorldArgs;
  const preparing = createSpecularSourceCandidate(f.options), failure = Error('observed dispatch failed');
  const rejected = assert.rejects(preparing, error => error === failure);
  f.hook.invoke = () => { throw failure; };
  assert.throws(() => f.hook.handler(f.args), error => error === failure);
  await rejected;
  assert.equal(f.hook.handler, null);
  assert.equal(f.hook.lastWorldArgs, undefined);
  assert.equal(f.compiled.length, 0);
  assert.equal(f.listeners.size, 0);
});

test('preflight rejects foreign source bank or invalid world plan without compiling', async () => {
  for (const invalid of ['bank', 'plan']) {
    const f = fixture();
    const owner = {...f.owner, pipelines: invalid === 'bank' ? {...f.bank} : f.bank,
      getDispatchPlan: () => ({passes: invalid === 'plan' ? ['specular'] : completePlan})};
    f.hook.lastWorldArgs = [f.encoder, owner, ...f.args.slice(2)];
    await assert.rejects(createSpecularSourceCandidate(f.options), /source bank changed|world plan unavailable/);
    assert.equal(f.hook.handler, null);
    assert.equal(f.compiled.length, 0);
    assert.equal(f.listeners.size, 0);
  }
});

test('ordinary frames use one dispatch, proxy only pipelines, preserve receiver/arguments and never allocate/map', async () => {
  const f = fixture();
  Object.freeze(f.bank);
  const descriptors = Object.getOwnPropertyDescriptors(f.owner);
  const candidate = await createSpecularSourceCandidate(f.options), before = {...f.counts};
  for (let n = 0; n < 3; n++) assert.equal(f.hook.handler(f.args), f.result);
  assert.ok(f.calls.every(args => args[1] === f.owner));
  candidate.setMode('candidate');
  for (let n = 0; n < 4; n++) assert.equal(f.hook.handler(f.args), f.result);
  const proxy = f.calls[3][1];
  assert.notEqual(proxy, f.owner);
  assert.notEqual(proxy.pipelines, f.bank);
  assert.notEqual(proxy.pipelines.trace, f.bank.trace);
  assert.notEqual(proxy.pipelines.specularExpand, f.bank.specularExpand);
  assert.equal(proxy.pipelines.atmosphere, f.bank.atmosphere);
  assert.equal(proxy.marker, f.owner.marker);
  assert.equal(proxy.method(), f.owner.marker);
  assert.equal(proxy.method, proxy.method);
  for (const call of f.calls.slice(3)) {
    assert.equal(call[1], proxy);
    for (const index of [0, 2, 3, 4]) assert.equal(call[index], f.args[index]);
  }
  assert.equal(f.calls.length, 7);
  assert.deepEqual(Object.getOwnPropertyDescriptors(f.owner), descriptors);
  assert.equal(f.context.pipelines, f.bank);
  await candidate.afterSubmit();
  assert.deepEqual(f.counts, before);
  const encodeArgs = [f.encoder, ['original', 'Spec', 'arguments'], {targetWidth: 3}];
  assert.equal(candidate.encode(...encodeArgs), f.specResult);
  assert.deepEqual(f.specCalls, [encodeArgs[1]]);
  assert.equal(f.calls.length, 7);
  await candidate.dispose();
});

test('plan/source/dimension guards fall back to one unchanged original dispatch', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  candidate.setMode('candidate');
  const inputs = [
    ...['glossy', 'indirect', 'glossyCopy', 'indirectCopy'].map(id => [...f.args.slice(0, 4), {plan: ['trace', id]}]),
    [...f.args.slice(0, 4), {plan: null}],
    [...f.args.slice(0, 4), {viewWidth: f.width - 1}],
    [...f.args.slice(0, 4), {viewHeight: f.height - 1}],
    [...f.args.slice(0, 4), {viewOffsetX: 1}],
    [f.encoder, {...f.owner, getDispatchPlan: () => ({passes: ['trace']}), pipelines: {...f.bank}}, ...f.args.slice(2)],
  ];
  // A missing plan is distinct from the mock's normal default plan.
  inputs[4][1] = {...f.owner, getDispatchPlan: () => ({passes: null})};
  const before = {...f.counts};
  for (const args of inputs) { assert.equal(f.hook.handler(args), f.result); assert.equal(f.calls.at(-1), args); }
  const original = f.bank.specularExpand;
  f.bank.specularExpand = {};
  assert.equal(f.hook.handler(f.args), f.result);
  assert.equal(f.calls.at(-1), f.args);
  f.bank.specularExpand = original;
  assert.equal(f.calls.length, inputs.length + 1);
  assert.equal(candidate.getStatus().sourceFrames.fallback, inputs.length + 1);
  assert.deepEqual(f.counts, before);
  await candidate.dispose();
});

test('outputOnly bypasses comparison/candidate work and preserves the queued comparison', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  candidate.setMode('candidate'); candidate.requestCompare('control');
  const args = [...f.args.slice(0, 4), {outputOnly: true}], before = {...f.counts};
  assert.equal(f.hook.handler(args), f.result);
  assert.equal(f.calls[0], args);
  assert.deepEqual(f.counts, before);
  f.hook.handler(f.args);
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[1][1], f.owner);
  assert.equal(f.calls[2][1], f.owner);
  await candidate.dispose();
});

for (const kind of ['control', 'candidate']) {
  test(`${kind} comparison dispatches original then ${kind === 'control' ? 'original' : 'variant'} and compares all seven fields`, async () => {
    const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
    candidate.setMode(kind === 'control' ? 'candidate' : 'full');
    candidate.requestCompare(kind);
    assert.equal(f.hook.handler(f.args), f.result);
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[0][1], f.owner);
    if (kind === 'control') assert.equal(f.calls[1][1], f.owner);
    else assert.notEqual(f.calls[1][1].pipelines.specularExpand, f.bank.specularExpand);
    assert.equal(f.counts.maps, 0);
    assert.equal(f.counts.copies, 14);
    assert.deepEqual(f.resources.filter(r => r.options).map(r => r.options.format), [
      'rgba16float', 'rgba16float', 'rgba32float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba16float',
      'rgba16float', 'rgba16float', 'rgba32float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba16float',
    ]);
    f.submit(); await candidate.afterSubmit();
    assert.deepEqual(f.events, [
      ['poison', 0x7fc02222], ['dispatch', false],
      ['poison', 0x7fc01111], ['dispatch', kind === 'candidate'],
    ]);
    const result = candidate.getStatus().comparison;
    assert.equal(result.pass, true);
    assert.equal(result.kind, kind);
    assert.equal(result.timingExcluded, true);
    assert.deepEqual(result.fields.map(field => [field.name, field.bits, field.differences, field.invalid]),
      fields.map(([name, , bits]) => [name, bits, 0, 0]));
    assert.equal(result.nonzero, f.width * f.height * 3);
    assert.equal(f.counts.maps, 14);
    assert.ok(f.resources.every(r => r.destroyed === 1));
    assert.ok(f.resources.filter(r => r.usage === (1 | 8)).every(r => r.unmapped === 1));
    const before = {...f.counts};
    f.hook.handler(f.args);
    assert.equal(f.calls.length, 3, 'comparison request consumed exactly once');
    assert.deepEqual(f.counts, before);
    assert.equal(candidate.getStatus().comparison, result);
    await candidate.dispose();
    assert.ok(f.resources.every(r => r.destroyed === 1));
  });
}

test('omit negative control detects all seven poisoned outputs, restores originals and keeps sticky failed report', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  candidate.setMode('candidate'); candidate.requestCompare('omit');
  assert.equal(f.hook.handler(f.args), f.result);
  assert.equal(f.calls.length, 2, 'one reference plus one restoration, no candidate world dispatch');
  assert.ok(f.calls.every(args => args[1] === f.owner));
  assert.equal(f.counts.copies, 14);
  f.submit(); await candidate.afterSubmit();
  const result = candidate.getStatus().comparison, channels = f.width * f.height * 4;
  assert.equal(result.kind, 'omit');
  assert.equal(result.pass, false);
  assert.equal(result.negativeControl, true);
  assert.equal(result.detected, true);
  assert.equal(result.timingExcluded, true);
  assert.equal(result.fields.length, 7);
  assert.equal(result.invalid, channels * 7);
  assert.deepEqual(result.fields.map(field => [field.name, field.bits, field.invalid]),
    fields.map(([name, , bits]) => [name, bits, channels]));
  for (const [, key, bits] of fields) {
    const words = bits === 32 ? new Uint32Array(f.views[key].data.buffer) : new Uint16Array(f.views[key].data.buffer);
    assert.ok(words.every(word => word === (bits === 32 ? 0x3f800000 : 0x3c00)),
      key + ': final live producer output restored after poisoned snapshot');
  }
  assert.equal(candidate.getStatus().ready, false);
  assert.equal(candidate.getStatus().mode, 'full');
  assert.equal(candidate.setMode('candidate'), false);
  candidate.requestCompare('candidate');
  assert.equal(candidate.getStatus().comparison, result);
  assert.equal(f.statuses.at(-1), result);
  assert.ok(f.resources.every(resource => resource.destroyed === 1));
  const before = {...f.counts};
  for (let frame = 0; frame < 120; frame++) f.hook.handler(f.args);
  assert.equal(f.calls.length, 122);
  assert.ok(f.calls.slice(2).every(args => args === f.args), 'failed control always falls back unchanged');
  assert.equal(candidate.getStatus().sourceFrames.fallback, 120);
  assert.equal(candidate.getStatus().comparison, result);
  assert.equal(candidate.getStatus().ready, false);
  assert.equal(f.statuses.at(-1), result, 'periodic fallback status must not overwrite negative evidence');
  await candidate.afterSubmit();
  assert.deepEqual(f.counts, before, 'fallback frames allocate no additional GPU resources or readbacks');
  await candidate.dispose();
  assert.equal(f.hook.handler, null);
  assert.ok(f.resources.every(resource => resource.destroyed === 1));
});

test('one-bit primary f32 difference is detected and latches original-only fallback', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  f.mutateWords = ({name, words, candidate}) => { if (name === 'primary' && candidate) words[0] = 0x3f800001; };
  candidate.requestCompare(); f.hook.handler(f.args); f.submit(); await candidate.afterSubmit();
  const status = candidate.getStatus();
  assert.equal(status.comparison.pass, false);
  assert.equal(status.comparison.differences, 1);
  assert.equal(status.comparison.fields.find(field => field.name === 'primary').differences, 1);
  assert.equal(status.ready, false);
  assert.equal(status.mode, 'full');
  assert.equal(candidate.setMode('candidate'), false);
  candidate.requestCompare();
  const before = {...f.counts};
  f.hook.handler(f.args);
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls.at(-1), f.args);
  assert.deepEqual(f.counts, before);
  await candidate.dispose();
});

test('nonfinite channels and zero/alpha-only HDR reject even when reference/candidate bytes agree', async () => {
  for (const failure of ['nonfinite', 'zero', 'alphaOnly']) {
    const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
    f.mutateWords = ({name, words}) => {
      if (failure === 'nonfinite' && name === 'primary') words[0] = 0x7fc01234;
      if (failure === 'zero' && name === 'hdr') words.fill(0);
      if (failure === 'alphaOnly' && name === 'hdr') {
        words.fill(0);
        for (let n = 3; n < words.length; n += 4) words[n] = 0x3c00;
      }
    };
    candidate.requestCompare('control'); f.hook.handler(f.args); f.submit(); await candidate.afterSubmit();
    const result = candidate.getStatus().comparison;
    assert.equal(result.pass, false);
    assert.equal(result.differences, 0);
    if (failure === 'nonfinite') assert.equal(result.invalid, 1);
    else assert.equal(result.nonzero, 0);
    assert.ok(f.resources.every(r => r.destroyed === 1));
    await candidate.dispose();
  }
});

test('diagnostic primary callback guard latches failure and invokes only the original', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  candidate.setMode('candidate'); candidate.requestCompare();
  const args = [...f.args.slice(0, 4), {afterPrimaryTrace() {}}], before = {...f.counts};
  f.hook.handler(args);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][1], f.owner);
  assert.equal(candidate.getStatus().ready, false);
  assert.deepEqual(f.counts, before);
  await candidate.dispose();
});

test('map rejection cleans every diagnostic allocation and latches original fallback', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  candidate.requestCompare(); f.hook.handler(f.args); f.submit();
  f.resources.find(r => r.usage === (1 | 8)).mapAsync = async () => { throw Error('mock map rejection'); };
  await assert.rejects(candidate.afterSubmit(), /mock map rejection/);
  assert.equal(candidate.getStatus().ready, false);
  assert.ok(f.resources.every(r => r.destroyed === 1));
  f.hook.handler(f.args);
  assert.equal(f.calls.at(-1), f.args);
  await candidate.dispose();
  assert.ok(f.resources.every(r => r.destroyed === 1));
});

test('uncaptured and synchronous dispatch errors latch failure without retaining handler after disposal', async () => {
  for (const kind of ['uncaptured', 'dispatch']) {
    const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
    const handler = f.hook.handler;
    candidate.setMode('candidate');
    if (kind === 'uncaptured') f.listeners.get('uncapturederror')({error: Error('mock GPU error')});
    else {
      const invoke = f.hook.invoke;
      f.hook.invoke = () => { throw Error('mock dispatch failure'); };
      assert.throws(() => handler(f.args), /mock dispatch failure/);
      f.hook.invoke = invoke;
    }
    assert.equal(candidate.getStatus().ready, false);
    assert.equal(candidate.setMode('candidate'), false);
    handler(f.args);
    assert.equal(f.calls.at(-1), f.args);
    const disposing = candidate.dispose();
    assert.equal(f.hook.handler, null);
    assert.equal(candidate.dispose(), disposing);
    await disposing;
    assert.equal(f.listeners.size, 0);
    assert.throws(() => handler(f.args), /disposed/);
  }
});

test('dispose defers pending resource retirement until queue completion without mapping', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  candidate.requestCompare(); f.hook.handler(f.args);
  const gate = deferred();
  f.device.queue.onSubmittedWorkDone = () => gate.promise;
  const disposing = candidate.dispose();
  await Promise.resolve();
  assert.equal(f.hook.handler, null);
  assert.ok(f.resources.every(r => r.destroyed === 0));
  gate.resolve(); await disposing;
  assert.ok(f.resources.every(r => r.destroyed === 1));
  assert.equal(f.counts.maps, 0);
});

test('dispose waits for active mapping and does not detach a replacement handler', async () => {
  const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
  candidate.requestCompare(); f.hook.handler(f.args); f.submit();
  const entered = deferred(), gate = deferred();
  f.resources.find(r => r.usage === (1 | 8)).mapAsync = async () => { entered.resolve(); await gate.promise; };
  const reading = candidate.afterSubmit();
  await entered.promise;
  const replacement = () => {};
  f.hook.handler = replacement;
  const disposing = candidate.dispose();
  await Promise.resolve(); await Promise.resolve();
  assert.ok(f.resources.every(r => r.destroyed === 0));
  gate.resolve(); await reading; await disposing;
  assert.equal(f.hook.handler, replacement);
  assert.ok(f.resources.every(r => r.destroyed === 1));
});

test('already-owned frame hook rejects without replacing handler or leaking event listener', async () => {
  const f = fixture(), existing = () => {};
  f.hook.handler = existing;
  await assert.rejects(createSpecularSourceCandidate(f.options), /already owned/);
  assert.equal(f.hook.handler, existing);
  assert.equal(f.listeners.size, 0, 'rejected construction must retire its uncaptured-error listener');
  assert.equal(f.compiled.length, 0, 'ownership rejection must precede compilation');
});

test('comparison requires every world producer in the dispatch plan', async () => {
  for (const missing of completePlan) {
    const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
    candidate.setMode('candidate'); candidate.requestCompare();
    const args = [...f.args.slice(0, 4), {plan: completePlan.filter(id => id !== missing)}];
    const before = {...f.counts};
    f.hook.handler(args);
    assert.equal(f.calls.length, 1, missing);
    assert.equal(f.calls[0][1], f.owner, missing);
    assert.equal(candidate.getStatus().ready, false, missing);
    assert.deepEqual(f.counts, before, missing);
    await candidate.dispose();
  }
});

test('producer poison rejects stale outputs in either arm for every captured field', async () => {
  for (const [name] of fields) for (const arm of [0, 1]) {
    const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
    // Prior frame data is finite/nonzero, so skipping the producer without a
    // clear could otherwise make both arms appear equal.
    for (const [, key, bits] of fields) {
      const words = bits === 32 ? new Uint32Array(f.views[key].data.buffer) : new Uint16Array(f.views[key].data.buffer);
      words.fill(bits === 32 ? 0x3f800000 : 0x3c00);
    }
    f.skipProducer = field => field.name === name && field.arm === arm;
    candidate.requestCompare('control'); f.hook.handler(f.args); f.submit(); await candidate.afterSubmit();
    const result = candidate.getStatus().comparison;
    assert.equal(result.pass, false, `${name} arm ${arm}`);
    assert.ok(result.fields.find(field => field.name === name).invalid > 0, `${name} arm ${arm}`);
    assert.ok(f.resources.every(resource => resource.destroyed === 1));
    await candidate.dispose();
  }
});

test('independent snapshot and readback poisons reject omitted copy commands', async () => {
  for (const omission of ['omitSnapshotCopy', 'omitReadbackCopy']) {
    const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
    f[omission] = true;
    candidate.requestCompare('control'); f.hook.handler(f.args); f.submit(); await candidate.afterSubmit();
    const result = candidate.getStatus().comparison;
    assert.equal(result.pass, false, omission);
    assert.ok(result.invalid > 0, omission);
    assert.ok(f.resources.every(resource => resource.destroyed === 1));
    await candidate.dispose();
  }
});

test('every captured field independently rejects a finite one-bit candidate difference', async () => {
  for (const [name] of fields) {
    const f = fixture(), candidate = await createSpecularSourceCandidate(f.options);
    f.mutateWords = field => {
      if (field.name === name && field.candidate) field.words[field.words.length - 1] ^= 1;
    };
    candidate.requestCompare(); f.hook.handler(f.args); f.submit(); await candidate.afterSubmit();
    const result = candidate.getStatus().comparison;
    assert.equal(result.pass, false, name);
    assert.equal(result.invalid, 0, name);
    assert.equal(result.differences, 1, name);
    assert.equal(result.fields.find(field => field.name === name).differences, 1, name);
    await candidate.dispose();
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE ||
  fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
test('exported seven-output runtime poison passes actual Naga validation (not GPU execution)', {
  skip: !existsSync(validator) && 'Naga validation executable unavailable; no build attempted',
}, () => {
  const code = createFrameComparisonPoisonWGSL();
  assert.match(code, /var<uniform> poison:vec4u/);
  assert.match(code, /bitcast<f32>\(poison.x\)/);
  assert.equal([...code.matchAll(/textureStore\(/g)].length, 7);
  assert.equal([...code.matchAll(/texture_storage_2d<rgba32float,write>/g)].length, 1);
  assert.equal([...code.matchAll(/texture_storage_2d<rgba16float,write>/g)].length, 6);
  const result = spawnSync(validator, [], {input: code, encoding: 'utf8', windowsHide: true, timeout: 30000});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
