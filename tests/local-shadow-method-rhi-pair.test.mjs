import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createLocalShadowMethodRhiPair} from '../tools/helpers/local-shadow-method-rhi-pair.mjs';

function fixture({driverError = null, popError = null, validation = null, diagnostics = [], hook = false,
  moduleError = null, infoError = null, saveError = null, prepareDescriptor, bindCandidate,
  reuseEquivalentSource = false, constantSource = false} = {}) {
  const saved = new Map(), compiled = [], modules = [], events = [], calls = [], specialized = [];
  const helper = createLocalShadowMethodRhiPair({save: async (name, value) => {
    if (saveError && name.endsWith('-diagnostics.json')) throw saveError;
    saved.set(name, value);
  },
    specialize(code, method, entry) {specialized.push({code, method, entry}); return constantSource ? code : code + `\n// method ${method}`;},
    prepareDescriptor, bindCandidate, reuseEquivalentSource});
  const raw = {
    pushErrorScope(kind) {events.push(['push', kind]);},
    async popErrorScope() {events.push(['pop']); if (popError) throw popError; return validation;},
    createShaderModule(descriptor) {
      if (moduleError) throw moduleError;
      const module = {descriptor, async getCompilationInfo() {if (infoError) throw infoError; return {messages: diagnostics};}};
      modules.push(module); if (hook) helper.module(module, descriptor); return module;
    },
    async createComputePipelineAsync(descriptor) {
      if (driverError) throw driverError;
      const pipeline = {descriptor}; compiled.push(pipeline); if (hook) helper.pipeline(pipeline, descriptor); return pipeline;
    },
  };
  const device = new Proxy(raw, {get(target, key) {
    assert.ok(key in target, `Unexpected device operation/allocation: ${String(key)}`); return target[key];
  }});
  const pass = {sentinel: {}, get token() {assert.equal(this, pass); return this.sentinel;},
    setPipeline(...args) {assert.equal(this, pass); calls.push(['setPipeline', ...args]); return 'pipeline-result';},
    setBindGroup(...args) {assert.equal(this, pass); calls.push(['setBindGroup', ...args]); return 'group-result';},
    dispatchWorkgroups(...args) {assert.equal(this, pass); calls.push(['dispatch', ...args]); return 'dispatch-result';},
    end(...args) {assert.equal(this, pass); calls.push(['end', ...args]); return 'end-result';}};
  const encoder = {sentinel: {}, get token() {assert.equal(this, encoder); return this.sentinel;},
    beginComputePass(...args) {assert.equal(this, encoder); calls.push(['begin', ...args]); return pass;},
    finish(...args) {assert.equal(this, encoder); calls.push(['finish', ...args]); return 'command-buffer';},
    copyBufferToBuffer(...args) {assert.equal(this, encoder); calls.push(['copy', ...args]); return 'copy-result';}};
  const add = (entry = 'directMain', code = 'fn shadeLocalInternal() {}', layout = {}) => {
    const module = {}, moduleDescriptor = {code, label: 'actual module', compilationHints: []};
    helper.module(module, moduleDescriptor);
    const descriptor = {label: 'actual pipeline', layout, compute: {module, entryPoint: entry, constants: {SAMPLES: 4}}, other: 'retained'};
    const pipeline = {}; helper.pipeline(pipeline, descriptor); return {pipeline, descriptor, moduleDescriptor};
  };
  return {helper, device, saved, compiled, modules, events, calls, specialized, encoder, pass, add};
}

test('exact source/layout/constants provenance, all affected swaps and unchanged pipeline identity', async () => {
  const f = fixture({hook: true}), direct = f.add(), specular = f.add('specularMain');
  const trace = f.add('traceMain'), expand = f.add('specularMain', 'fn expandOnly() {}');
  assert.throws(() => f.helper.selectFrameVariant('candidate', 3), /preparation/);
  await f.helper.prepare(f.device);
  assert.equal(f.compiled.length, 8); assert.equal(f.helper.getStatus().affectedPipelines, 2);
  for (const [index, original] of [direct, specular].entries()) {
    for (const candidate of f.compiled.slice(index * 4, index * 4 + 4)) {
      assert.equal(candidate.descriptor.layout, original.descriptor.layout);
      assert.deepEqual(candidate.descriptor.compute.constants, {SAMPLES: 4});
      assert.deepEqual({...candidate.descriptor, compute: {...candidate.descriptor.compute, module: original.descriptor.compute.module}}, original.descriptor);
      assert.equal(candidate.descriptor.compute.module.descriptor.compilationHints, original.moduleDescriptor.compilationHints);
    }
  }
  const proxy = f.helper.interceptEncoder(f.encoder);
  for (const role of ['reference', 'candidate']) {
    f.helper.selectFrameVariant(role, 3);
    const pass = proxy.beginComputePass({label: 'existing-pass'});
    for (const p of [direct, specular, trace, expand]) assert.equal(pass.setPipeline(p.pipeline), 'pipeline-result');
  }
  assert.deepEqual(f.calls.filter(c => c[0] === 'setPipeline').map(c => c[1]),
    [direct.pipeline, specular.pipeline, trace.pipeline, expand.pipeline, f.compiled[0], f.compiled[4], trace.pipeline, expand.pipeline]);
  const report = f.helper.getReport();
  assert.equal(report.defaultActivated, false); assert.match(report.scope, /QA-only/);
  assert.equal(report.pipelines.length, 2);
  for (const row of report.pipelines) {
    assert.deepEqual(row.constants, {SAMPLES: 4});
    for (const alt of row.alternatives) {
      assert.equal(alt.sha256, createHash('sha256').update(f.saved.get(alt.sourceFile)).digest('hex'));
      assert.deepEqual(f.saved.get(alt.diagnosticsFile), []);
    }
  }
  report.pipelines.length = 0; assert.equal(f.helper.getReport().pipelines.length, 2);
  assert.ok(f.saved.has('local-shadow-pair-pipelines.json'));
  assert.throws(() => f.add('directMain'), /after preparation/);
  assert.equal(f.helper.getStatus().state, 'error');
});

test('F32 buckets deduplicate compilation and exact 2.5 never selects analytic line bucket', async () => {
  const f = fixture(), original = f.add();
  await f.helper.prepare(f.device, [2, 2.49, 2.5, 2.5 + 1e-9, 3]);
  assert.equal(f.compiled.length, 3);
  const pass = f.helper.interceptEncoder(f.encoder).beginComputePass();
  for (const [method, expected] of [[2.1, 0], [2.5, 1], [2.5 + 1e-9, 1], [2.500001, 2], [3, 2]]) {
    f.helper.selectFrameVariant('candidate', method); pass.setPipeline(original.pipeline);
    assert.equal(f.calls.at(-1)[1], f.compiled[expected]);
  }
  for (const method of [0, 1, NaN, Infinity, -1, 3.1, '3', null, undefined])
    assert.throws(() => f.helper.selectFrameVariant('reference', method));
  assert.throws(() => f.helper.selectFrameVariant('canonical', 3), /Unknown/);
  const boundaries = fixture(); boundaries.add();
  await boundaries.helper.prepare(boundaries.device, [0, .5 - 1e-9, .5, 1.5, 1.500001, 2.499999, 2.5, 2.500001]);
  assert.equal(boundaries.compiled.length, 5);
  assert.deepEqual(boundaries.helper.getStatus().methods, [0, .5, Math.fround(1.500001), 2.5, Math.fround(2.500001)]);
});

test('proxy changes only setPipeline: receiver, arguments, return values and dispatch count stay exact', async () => {
  const f = fixture(), original = f.add(); await f.helper.prepare(f.device, [3]);
  assert.deepEqual(f.calls, [], 'preparation does not encode or dispatch');
  f.helper.selectFrameVariant('candidate', 3);
  const encoder = f.helper.interceptEncoder(f.encoder), descriptor = {}, extra = {}, group = {}, offsets = new Uint32Array([256]);
  assert.equal(encoder.token, f.encoder.sentinel);
  const pass = encoder.beginComputePass(descriptor, extra); assert.equal(pass.token, f.pass.sentinel);
  pass.setPipeline(original.pipeline, extra);
  assert.equal(pass.setBindGroup(2, group, offsets, 0, 1), 'group-result');
  assert.equal(pass.dispatchWorkgroups(2, 3, 4), 'dispatch-result');
  assert.equal(pass.end(extra), 'end-result');
  assert.equal(encoder.copyBufferToBuffer(group, 0, extra, 256, 16), 'copy-result');
  assert.equal(encoder.finish(descriptor), 'command-buffer');
  assert.deepEqual(f.calls, [['begin', descriptor, extra], ['setPipeline', f.compiled[0], extra],
    ['setBindGroup', 2, group, offsets, 0, 1], ['dispatch', 2, 3, 4], ['end', extra],
    ['copy', group, 0, extra, 256, 16], ['finish', descriptor]]);
});

test('driver, shader and error-scope failures remain explicit, scopes pop, and no retries occur', async () => {
  for (const options of [{driverError: Error('driver failed')}, {diagnostics: [{type: 'error', message: 'bad WGSL'}]},
    {validation: {message: 'layout invalid'}}, {popError: Error('pop failed')},
    {moduleError: Error('module failed')}, {infoError: Error('info failed')}, {saveError: Error('save failed')},
    {driverError: Error('driver failed'), popError: Error('pop failed')}]) {
    const f = fixture(options), original = f.add();
    await assert.rejects(f.helper.prepare(f.device), /driver|diagnostics|layout|pop|module|info|save/);
    assert.deepEqual(f.events, [['push', 'validation'], ['pop']]);
    assert.equal(f.helper.getStatus().state, 'error'); assert.ok(f.helper.getStatus().error);
    if (options.driverError && options.popError) assert.match(f.helper.getStatus().error, /driver failed.*pop failed/);
    const before = f.events.length;
    await assert.rejects(f.helper.prepare(f.device), /already attempted/); assert.equal(f.events.length, before);
    assert.throws(() => f.helper.selectFrameVariant('candidate', 3));
    assert.throws(() => f.helper.interceptEncoder(f.encoder).beginComputePass().setPipeline(original.pipeline));
  }
});

test('partially prepared alternatives cannot be selected, and failure never publishes a subset', async () => {
  const f = fixture(); f.add();
  let release;
  const hold = new Promise(resolve => {release = resolve;});
  let attempts = 0;
  const device = {...f.device, async createComputePipelineAsync(descriptor) {
    attempts++;
    if (attempts === 2) {await hold; throw Error('second method failed');}
    return f.device.createComputePipelineAsync(descriptor);
  }};
  const pending = f.helper.prepare(device);
  const rejected = assert.rejects(pending, /second method failed/);
  for (let i = 0; i < 30 && attempts < 2; i++) await Promise.resolve();
  assert.equal(attempts, 2); assert.equal(f.helper.getStatus().state, 'preparing');
  assert.throws(() => f.helper.selectFrameVariant('candidate', 3), /preparation/);
  release(); await rejected;
  assert.equal(f.helper.getStatus().state, 'error'); assert.equal(f.compiled.length, 1);
  assert.deepEqual(f.helper.getReport().pipelines, []);
  assert.equal(f.saved.has('local-shadow-pair-pipelines.json'), false);
  assert.equal(f.events.filter(e => e[0] === 'push').length, 2);
  assert.equal(f.events.filter(e => e[0] === 'pop').length, 2);
});

test('missing source/affected stages/invalid methods reject without driver work; descriptor snapshots survive caller mutation', async () => {
  const empty = fixture(); await assert.rejects(empty.helper.prepare(empty.device), /No affected/);
  assert.deepEqual(empty.events, []);
  const missing = fixture();
  assert.throws(() => missing.helper.pipeline({}, {compute: {module: {}, entryPoint: 'directMain'}}), /provenance/);
  for (const methods of [[], [NaN], ['3'], [4], null]) {
    const f = fixture(); f.add(); await assert.rejects(f.helper.prepare(f.device, methods)); assert.deepEqual(f.events, []);
  }
  const f = fixture(), original = f.add();
  original.descriptor.compute.constants.SAMPLES = 999;
  original.descriptor.compute.entryPoint = 'mutated'; original.moduleDescriptor.code = 'mutated';
  await f.helper.prepare(f.device, [3]);
  assert.equal(f.specialized[0].code, 'fn shadeLocalInternal() {}');
  assert.equal(f.compiled[0].descriptor.compute.entryPoint, 'directMain');
  assert.deepEqual(f.compiled[0].descriptor.compute.constants, {SAMPLES: 4});
});

test('async descriptor hook retains shader/entry/constants, tracks actual returned descriptor and never mutates original', async () => {
  const returned = [], seen = [], layout = {};
  const f = fixture({hook: true, async prepareDescriptor(args) {
    seen.push(args); await Promise.resolve();
    const changed = {...args.descriptor, label: 'hooked', layout,
      compute: {...args.descriptor.compute, constants: {...args.descriptor.compute.constants}}};
    returned.push(changed); return changed;
  }});
  const a = f.add(), b = f.add('specularMain'), originals = [a, b];
  await f.helper.prepare(f.device, [3, 2.5]);
  assert.equal(f.helper.getStatus().affectedPipelines, 2);
  assert.deepEqual(seen.map(a => [a.recordIndex, a.method]), [[0, 3], [0, 2.5], [1, 3], [1, 2.5]]);
  for (let i = 0; i < returned.length; i++) {
    assert.equal(seen[i].device, f.device); assert.equal(seen[i].code, f.modules[i].descriptor.code);
    assert.equal(f.compiled[i].descriptor, returned[i]); assert.equal(returned[i].layout, layout);
    assert.notEqual(seen[i].descriptor.compute, originals[Math.floor(i / 2)].descriptor.compute);
    assert.notEqual(seen[i].descriptor.compute.constants, originals[Math.floor(i / 2)].descriptor.compute.constants);
  }
  for (const original of originals) {
    assert.equal(original.descriptor.label, 'actual pipeline'); assert.notEqual(original.descriptor.layout, layout);
    assert.deepEqual(original.descriptor.compute.constants, {SAMPLES: 4});
  }
});

test('invalid descriptor hook returns and compute mutations reject, drain scopes, and cannot alter original metadata', async () => {
  for (const change of [() => undefined, () => null, () => 1,
    d => ({...d, compute: {...d.compute, module: {}}}),
    d => ({...d, compute: {...d.compute, entryPoint: 'other'}}),
    d => {d.compute.constants.SAMPLES = 9; return d;}]) {
    const f = fixture({prepareDescriptor: ({descriptor}) => change(descriptor)}), original = f.add();
    await assert.rejects(f.helper.prepare(f.device, [3]), /prepareDescriptor/);
    assert.deepEqual(f.events, [['push', 'validation'], ['pop']]); assert.equal(f.compiled.length, 0);
    assert.equal(f.helper.getStatus().state, 'error'); assert.deepEqual(original.descriptor.compute.constants, {SAMPLES: 4});
    assert.equal(original.descriptor.compute.entryPoint, 'directMain');
    await assert.rejects(f.helper.prepare(f.device), /already attempted/);
  }
  const f = fixture({popError: Error('pop failed'), async prepareDescriptor() {throw Error('hook failed');}}); f.add();
  await assert.rejects(f.helper.prepare(f.device), /hook failed.*pop failed/);
  assert.deepEqual(f.events, [['push', 'validation'], ['pop']]); assert.equal(f.helper.getStatus().state, 'error');
});

test('binding hook runs synchronously only after an affected candidate setPipeline and preserves its return value', async () => {
  const bound = [];
  const f = fixture({bindCandidate(args) {
    assert.equal(args.pass, f.pass); assert.deepEqual(f.calls.at(-1), ['setPipeline', args.pipeline]);
    bound.push(args); args.pass.setBindGroup(3, 'root-group');
  }});
  const original = f.add(), other = f.add('traceMain'); await f.helper.prepare(f.device, [3]);
  const pass = f.helper.interceptEncoder(f.encoder).beginComputePass();
  f.helper.selectFrameVariant('reference', 3); pass.setPipeline(original.pipeline);
  f.helper.selectFrameVariant('candidate', 3); pass.setPipeline(other.pipeline);
  assert.equal(bound.length, 0);
  assert.equal(pass.setPipeline(original.pipeline), 'pipeline-result');
  assert.equal(bound.length, 1); assert.equal(bound[0].originalPipeline, original.pipeline);
  assert.equal(bound[0].pipeline, f.compiled[0]);
  assert.deepEqual(f.calls.slice(-2), [['setPipeline', f.compiled[0]], ['setBindGroup', 3, 'root-group']]);
});

test('binding hook failures propagate and stop subsequent affected use; async bindings reject', async () => {
  for (const bindCandidate of [() => {throw Error('bind failed');}, () => Promise.resolve()]) {
    const f = fixture({bindCandidate}), original = f.add(); await f.helper.prepare(f.device, [3]);
    f.helper.selectFrameVariant('candidate', 3);
    const pass = f.helper.interceptEncoder(f.encoder).beginComputePass();
    assert.throws(() => pass.setPipeline(original.pipeline), /bind failed|synchronous/);
    assert.deepEqual(f.calls.at(-1), ['setPipeline', f.compiled[0]]);
    assert.equal(f.helper.getStatus().state, 'error');
    assert.throws(() => pass.setPipeline(original.pipeline));
    await assert.rejects(f.helper.prepare(f.device), /already attempted/);
  }
});

test('opt-in equivalent source compiles once per original record but retains all four method buckets', async () => {
  const f = fixture({reuseEquivalentSource:true, constantSource:true, hook:true,
    diagnostics:[{type:'warning', message:'retained warning', lineNum:2}]});
  const layout = {}, originals = [f.add('directMain', 'fn shadeLocalInternal() {}', layout),
    f.add('directMain', 'fn shadeLocalInternal() {}', layout)];
  await f.helper.prepare(f.device);
  assert.equal(f.compiled.length,2); assert.equal(f.modules.length,2);
  assert.equal(f.specialized.length,8);
  assert.deepEqual(f.events,[['push','validation'],['pop'],['push','validation'],['pop']]);
  assert.notEqual(f.compiled[0],f.compiled[1], 'No cross-record reuse even with identical code and layout');
  assert.ok(f.compiled.every(p=>p.descriptor.layout===layout));
  assert.deepEqual(f.helper.getStatus().methods,[3,0,2,2.5]);
  const pass = f.helper.interceptEncoder(f.encoder).beginComputePass();
  for (const method of [3,0,2,2.5]) {
    f.helper.selectFrameVariant('candidate',method);
    for (const [i,original] of originals.entries()) {
      pass.setPipeline(original.pipeline);assert.equal(f.calls.at(-1)[1],f.compiled[i]);
    }
    f.helper.selectFrameVariant('reference',method);
    for (const original of originals) {
      pass.setPipeline(original.pipeline);assert.equal(f.calls.at(-1)[1],original.pipeline);
    }
  }
  const report = f.helper.getReport();assert.equal(report.reuseEquivalentSource,true);
  for (const row of report.pipelines) {
    assert.deepEqual(row.alternatives.map(a=>a.method),[3,0,2,2.5]);
    assert.deepEqual(row.alternatives.map(a=>a.reusedFromMethod),[null,3,3,3]);
    for (const alt of row.alternatives) {
      assert.equal(f.saved.get(alt.sourceFile),'fn shadeLocalInternal() {}');
      assert.deepEqual(f.saved.get(alt.diagnosticsFile),[{type:'warning',message:'retained warning',lineNum:2}]);
    }
  }
  assert.equal(f.saved.get('local-shadow-pair-pipelines.json').reuseEquivalentSource,true);
});

test('reuse opt-in rejects hooks and non-explicit layouts before GPU compilation', async () => {
  for (const hooks of [{prepareDescriptor:({descriptor})=>descriptor},{bindCandidate:()=>{}}])
    assert.throws(()=>fixture({reuseEquivalentSource:true,...hooks}),/disallows/);
  assert.throws(()=>fixture({reuseEquivalentSource:1}),/boolean/);
  for (const layout of ['auto',null,undefined]) {
    const f = fixture({reuseEquivalentSource:true}), original=f.add();
    // Observe a second actual descriptor with the unsupported layout.
    const module={};f.helper.module(module,{code:'fn shadeLocalInternal() {}'});
    f.helper.pipeline({}, {layout,compute:{module,entryPoint:'directMain'}});
    await assert.rejects(f.helper.prepare(f.device),/explicit pipeline layout/);
    assert.equal(f.compiled.length,0);assert.deepEqual(f.events,[]);
    assert.equal(f.helper.getStatus().state,'error');
    assert.throws(()=>f.helper.selectFrameVariant('candidate',3));
    assert.ok(original);
  }
});

test('default constant-source path still compiles every bucket with unchanged report shape', async () => {
  const f = fixture({constantSource:true});f.add();await f.helper.prepare(f.device);
  assert.equal(f.compiled.length,4);assert.equal(f.modules.length,4);
  assert.equal(Object.hasOwn(f.helper.getStatus(),'reuseEquivalentSource'),false);
  const manifest=f.saved.get('local-shadow-pair-pipelines.json');
  assert.equal(Object.hasOwn(manifest,'reuseEquivalentSource'),false);
  assert.ok(manifest.pipelines[0].alternatives.every(a=>!Object.hasOwn(a,'reusedFromMethod')));
});
