import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import { analyzeHdrPair } from '../engine/render/hdr-pair-error.mjs';

const source = readFileSync(new URL('../rhi/webgpu-aerial-comparison.js', import.meta.url), 'utf8');
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function fixture({ deferredMaps = false, fieldFailure = false, constructionFailure = 0, deferredDrain = false,
  poison = false, omitCompute = false, bindingFailure = false, validation = null } = {}) {
  const textures = [], buffers = [], groups = [], events = [], commands = [], fields = [], timers = new Map();
  let analyzeCalls = 0, borrowedDestroyed = 0, constructions = 0;
  const drain = deferred();
  const window = {};
  vm.runInNewContext(source, { window, GPUTextureUsage: { STORAGE_BINDING: 4, COPY_SRC: 8, COPY_DST: 16 },
    GPUBufferUsage: { COPY_DST: 1, MAP_READ: 2 }, GPUMapMode: { READ: 1 },
    setTimeout(fn, ms) { assert.equal(ms, 15000); const id = setTimeout(fn, ms); timers.set(id, fn); return id; },
    clearTimeout(id) { clearTimeout(id); timers.delete(id); } });
  const device = { limits: { maxTextureDimension2D: 8192, maxBufferSize: 1 << 28 },
    pushErrorScope(value) { events.push(['push', value]); }, popErrorScope() { events.push(['pop']); return Promise.resolve(validation); },
    queue: { writeBuffer(buffer, offset, data) { buffer.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset); events.push(['poison']); },
      writeTexture({ texture }, data) { texture.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)); },
      onSubmittedWorkDone() { events.push(['drain']); return deferredDrain ? drain.promise : Promise.resolve(); } },
    createTexture(desc) {
      const texture = { desc, data: new Uint8Array(desc.size[0] * desc.size[1] * 8), destroyed: 0,
        createView() { return { texture }; }, destroy() { this.destroyed++; } };
      textures.push(texture); return texture;
    },
    createBuffer(desc) {
      const gate = deferred(), buffer = { desc, data: new Uint8Array(desc.size), mapState: 'unmapped', destroyed: 0, maps: 0, gate,
        mapAsync() { this.maps++; this.mapState = 'pending';
          const promise = deferredMaps ? gate.promise : Promise.resolve();
          return promise.then(() => { this.mapState = 'mapped'; }, e => { this.mapState = 'unmapped'; throw e; }); },
        getMappedRange() { assert.equal(this.mapState, 'mapped'); return this.data.buffer; },
        unmap() { const pending = this.mapState === 'pending'; this.mapState = 'unmapped'; if (pending) gate.reject(Error('cancelled map')); },
        destroy() { assert.notEqual(this.mapState, 'pending'); this.destroyed++; } };
      buffers.push(buffer); return buffer;
    },
    createBindGroup(desc) { if (bindingFailure) throw Error('binding failure'); groups.push(desc); return desc; },
  };
  const views = Object.freeze(Object.fromEntries(['gbufHit0View', 'gbufHit1View', 'gbufHit2View', 'gbufHit3View',
    'litColorView', 'fxTempView', 'fxScratchView', 'fxColorView'].map(key => [key, Object.freeze({ key, destroy() { borrowedDestroyed++; } })])));
  const runtime = Object.freeze({ producer: {}, resolve: {}, producerLayout: {}, resolveLayout: {} });
  const metadata = { serial: 7, generation: 3, viewSlot: 1, source: 'full', view: { width: 3, height: 2, offset: 4 } };
  function fill(texture, poisoned = false) {
    const data = new DataView(texture.data.buffer);
    for (let y = 0; y < 2; y++) for (let x = 4; x < 7; x++) [0x3c00, 0x3800, 0x4000, 0x3c00].forEach((w, c) =>
      data.setUint16((y * 11 + x) * 8 + c * 2, poisoned ? 0x7e00 : w, true));
  }
  const encoder = { beginComputePass({ label }) {
    events.push(['begin', label]); let group;
    return { setPipeline() {}, setBindGroup(index, value) { if (index === 1) group = value; },
      dispatchWorkgroups(x, y) { events.push(['dispatch', x, y]); commands.push(() => {
        if (!omitCompute) {
          if (group.produce) group.produce();
          else fill(group.entries.find(e => e.binding === 5).resource.texture, group.poison?.() ?? false);
        }
      }); },
      end() { events.push(['end']); } };
  }, copyTextureToBuffer(src, dest, size) {
    events.push(['copy', src.origin, size, dest.bytesPerRow]);
    commands.push(() => {
      for (let y = 0; y < size[1]; y++) {
        const start = ((y + src.origin[1]) * src.texture.desc.size[0] + src.origin[0]) * 8;
        dest.buffer.data.set(src.texture.data.subarray(start, start + size[0] * 8), y * dest.bytesPerRow);
      }
    });
  } };
  const owner = window.EngineWebGPUAerialComparison.create({ device,
    createFieldOwner() {
      if (++constructions === constructionFailure) throw Error('field construction failed');
      const field = { disposed: 0, encode(args) {
      events.push(['field']); field.args = args;
      if (fieldFailure === true || fieldFailure === fields.indexOf(field) + 1) throw Error('field encoding failed');
      let produced = false;
      for (const label of ['aerial-field-produce', 'aerial-field-resolve']) {
        const pass = args.encoder.beginComputePass({ label });
        pass.setPipeline(args.runtime.producer); pass.setBindGroup(0, args.sceneBindGroup);
        pass.setBindGroup(1, label === 'aerial-field-produce' ? { produce() { produced = true; } }
          : { entries: [{ binding: 5, resource: args.views.fxColorView }], poison: () => poison || !produced });
        pass.dispatchWorkgroups(1, 1); pass.end();
      }
    }, dispose() { this.disposed++; } }; fields.push(field); return field; },
    analyze(input) { analyzeCalls++; return analyzeHdrPair(input); } });
  const args = { encoder, canonicalPipeline: Object.freeze({ getBindGroupLayout(index) { assert.equal(index, 1); return 'canonical-layout'; } }),
    runtime, sceneBindGroup: Object.freeze({ scene: true }), views, input: 'fxTemp',
    targetWidth: 11, targetHeight: 2, viewWidth: 3, viewHeight: 2, viewOffsetX: 4, metadata };
  return { owner, args, textures, buffers, groups, events, fields, timers, drain,
    get analyzeCalls() { return analyzeCalls; }, get borrowedDestroyed() { return borrowedDestroyed; },
    submit() { for (const command of commands) command(); owner.submitted(); } };
}
test('same-view canonical/field encodes use private targets, exact bindings/offset copies and detached metadata', async () => {
  const f = fixture(); assert.equal(f.owner.encode(f.args), false); assert.equal(f.textures.length, 0);
  const pending = f.owner.request(); assert.equal(f.owner.request(), pending);
  assert.equal(f.owner.encode(f.args), true); assert.equal(f.owner.encode(f.args), false);
  assert.equal(f.textures.length, 2); assert.equal(f.buffers.length, 2);
  assert.deepEqual(Array.from(f.groups[0].entries, e => e.binding), [0, 1, 2, 3, 5, 9]);
  assert.equal(f.groups[0].entries.at(-1).resource, f.args.views.fxTempView);
  assert.notEqual(f.groups[0].entries.find(e => e.binding === 5).resource, f.args.views.fxColorView);
  assert.equal(f.fields[0].args.encoder, f.args.encoder); assert.equal(f.fields[0].args.sceneBindGroup, f.args.sceneBindGroup);
  assert.equal(f.fields[0].args.views.gbufHit0View, f.args.views.gbufHit0View);
  assert.notEqual(f.fields[0].args.views.fxColorView, f.args.views.fxColorView);
  assert.deepEqual(f.events.filter(e => e[0] === 'copy').map(e => JSON.parse(JSON.stringify(e.slice(1)))),
    [[[4, 0, 0], [3, 2], 256], [[4, 0, 0], [3, 2], 256]]);
  assert.ok(f.buffers.every(b => new Uint16Array(b.data.buffer).every(w => w === 0x7e00)));
  f.args.metadata.serial = 99; f.args.metadata.view.offset = 0;
  f.submit(); f.owner.submitted(); const result = await pending; await tick();
  assert.equal(result.analysis.status, 'PASS'); assert.equal(result.metadata.serial, 7); assert.equal(result.metadata.view.offset, 4);
  assert.ok(Object.isFrozen(result.metadata.view)); assert.equal(f.analyzeCalls, 1);
  assert.ok(f.buffers.every(b => b.maps === 1 && b.destroyed === 1));
  assert.ok(f.textures.every(t => t.destroyed === 1)); assert.equal(f.fields[0].disposed, 1);
  assert.equal(f.borrowedDestroyed, 0); assert.equal(f.timers.size, 0);
  await f.owner.close();
});
test('NaN candidate, omitted submit/copies and validation errors reject rather than report equal zeros', async () => {
  for (const mode of ['poison', 'omitted', 'omitted-compute', 'validation']) {
    const f = fixture({ poison: mode === 'poison', omitCompute: mode === 'omitted-compute', validation: mode === 'validation' ? { message: 'invalid encoder' } : null });
    const pending = f.owner.request(); f.owner.encode(f.args);
    if (mode === 'omitted') f.owner.submitted(); else f.submit();
    await assert.rejects(pending, /Nonfinite|validation/); await f.owner.close();
    assert.ok(f.buffers.every(b => b.destroyed === 1)); assert.equal(f.borrowedDestroyed, 0);
  }
});
test('map failure waits for sibling mapping before unmap/destruction', async () => {
  const f = fixture({ deferredMaps: true }), pending = f.owner.request(); f.owner.encode(f.args); f.submit(); await tick();
  f.buffers[0].gate.reject(Error('first map rejected')); await tick();
  assert.ok(f.buffers.every(b => b.destroyed === 0));
  f.buffers[1].gate.resolve(); await assert.rejects(pending, /first map rejected/); await f.owner.close();
  assert.ok(f.buffers.every(b => b.mapState === 'unmapped' && b.destroyed === 1)); assert.equal(f.timers.size, 0);
});
test('bounded map timeout cancels and drains maps, clearing its timer', async () => {
  const f = fixture({ deferredMaps: true }), pending = f.owner.request(); f.owner.encode(f.args); f.submit(); await tick();
  assert.equal(f.timers.size, 1);
  [...f.timers.values()][0]();
  await assert.rejects(pending, /timeout/); await f.owner.close();
  assert.ok(f.buffers.every(b => b.destroyed === 1 && b.mapState === 'unmapped'));
  assert.equal(f.timers.size, 0);
});
test('close promptly rejects capture but drains both maps before destroying; no late analysis', async () => {
  const f = fixture({ deferredMaps: true }), pending = f.owner.request(); f.owner.encode(f.args); f.submit(); await tick();
  const closing = f.owner.close(); assert.equal(f.owner.close(), closing);
  await assert.rejects(pending, /closed/); assert.ok(f.buffers.every(b => b.destroyed === 0));
  f.buffers[0].gate.resolve(); await tick(); assert.ok(f.buffers.every(b => b.destroyed === 0));
  f.buffers[1].gate.resolve(); await closing;
  assert.equal(f.analyzeCalls, 0); assert.ok(f.buffers.every(b => b.destroyed === 1));
  assert.equal(f.owner.getStatus().state, 'closed'); assert.equal(f.owner.getStatus().pending, false);
  await assert.rejects(f.owner.request(), /closed/); assert.equal(f.owner.encode(f.args), false);
});
test('unsubmitted abort/close frees only owned resources, retains falsey abort reason and permits later requests', async () => {
  const f = fixture(); let pending = f.owner.request(); f.owner.encode(f.args);
  assert.equal(f.owner.abortUnsubmitted(0), true); await assert.rejects(pending, e => e === 0);
  assert.ok(f.buffers.every(b => b.maps === 0 && b.destroyed === 1));
  assert.equal(f.owner.abortUnsubmitted(), false);
  pending = f.owner.request(); const closing = f.owner.close(); await assert.rejects(pending, /closed/); await closing;
  assert.equal(f.borrowedDestroyed, 0);
  const other = fixture(), next = other.owner.request(); other.owner.encode(other.args);
  await other.owner.close(); await assert.rejects(next, /closed/);
  assert.ok(other.textures.every(t => t.destroyed === 1));
});
test('bad budgets/metadata/dependencies reject request visibly before allocating or encoding', async () => {
  for (const patch of [{ viewWidth: 0 }, { viewWidth: 1000001 }, { targetWidth: 2000001 }, { targetHeight: 2000001 },
    { viewOffsetX: -1 }, { viewOffsetX: 10 }, { input: 'unknown' }, { views: {} }, { runtime: {} },
    { metadata: { bad: undefined } }, { metadata: { bad: NaN } },
    ...[null, false, {}, { producer: {}, resolve: {}, producerLayout: {} }].map(referenceRuntime => ({ referenceRuntime })),
    ...['producer', 'resolve', 'producerLayout', 'resolveLayout'].map(missing => ({ referenceRuntime:
      Object.fromEntries(['producer', 'resolve', 'producerLayout', 'resolveLayout'].filter(key => key !== missing).map(key => [key, {}])) })),
    ...[null, 0, 1, 'false', {}].map(omitCandidateProducer => ({ omitCandidateProducer }))]) {
    const f = fixture(), pending = f.owner.request();
    assert.equal(f.owner.encode({ ...f.args, ...patch }), false); await assert.rejects(pending);
    assert.equal(f.textures.length, 0); assert.equal(f.buffers.length, 0); assert.equal(f.fields.length, 0);
    assert.equal(f.events.length, 0); await f.owner.close();
  }
  const f = fixture(), pending = f.owner.request(); let getters = 0;
  assert.equal(f.owner.encode({ ...f.args, metadata: { get serial() { getters++; return 1; } } }), false);
  await assert.rejects(pending, /accessors/); assert.equal(getters, 0); await f.owner.close();
});

function referenceArgs(f, patch = {}) {
  return { ...f.args, canonicalPipeline: undefined, referenceRuntime: { ...f.args.runtime }, ...patch };
}

test('reference field uses a separate owner and identical scene/view inputs without canonical access', async () => {
  const f = fixture(), pending = f.owner.request();
  const args = referenceArgs(f, { canonicalPipeline: { getBindGroupLayout() { throw Error('canonical accessed'); } } });
  assert.equal(f.owner.encode(args), true);
  assert.equal(f.groups.length, 0); assert.equal(f.fields.length, 2);
  const [candidate, reference] = f.fields;
  assert.notEqual(candidate, reference);
  for (const key of ['encoder', 'sceneBindGroup', 'input', 'targetWidth', 'targetHeight', 'viewWidth', 'viewHeight', 'viewOffsetX']) {
    assert.equal(candidate.args[key], args[key]); assert.equal(reference.args[key], args[key]);
  }
  for (const key of Object.keys(args.views).filter(key => key !== 'fxColorView')) {
    assert.equal(candidate.args.views[key], args.views[key]); assert.equal(reference.args.views[key], args.views[key]);
  }
  assert.equal(candidate.args.runtime, args.runtime); assert.equal(reference.args.runtime, args.referenceRuntime);
  assert.equal(reference.args.views.fxColorView.texture, f.textures[0]);
  assert.equal(candidate.args.views.fxColorView.texture, f.textures[1]);
  assert.ok(f.textures.every(t => new Uint16Array(t.data.buffer).every(w => w === 0x7e00)));
  assert.ok(f.buffers.every(b => new Uint16Array(b.data.buffer).every(w => w === 0x7e00)));
  assert.ok(!f.events.some(e => e[1] === 'aerial-comparison-canonical'));
  f.submit(); assert.equal((await pending).analysis.status, 'PASS'); await f.owner.close();
  assert.ok(f.fields.every(field => field.disposed === 1));
});

test('candidate omission really suppresses only its exact producer pass, preserving reference and resolve', async () => {
  for (const reference of [false, true]) {
    const f = fixture(), pending = f.owner.request();
    const args = reference ? referenceArgs(f) : f.args;
    assert.equal(f.owner.encode({ ...args, omitCandidateProducer: true }), true);
    const wrapped = f.fields[0].args.encoder;
    assert.notEqual(wrapped, f.args.encoder);
    assert.equal(f.events.filter(e => e[1] === 'aerial-field-produce').length, reference ? 1 : 0);
    assert.equal(f.events.filter(e => e[1] === 'aerial-field-resolve').length, reference ? 2 : 1);
    wrapped.beginComputePass({ label: 'aerial-field-produce-extra' }).end();
    assert.ok(f.events.some(e => e[1] === 'aerial-field-produce-extra'));
    if (reference) assert.equal(f.fields[1].args.encoder, f.args.encoder);
    f.submit(); await assert.rejects(pending, /Nonfinite/); await f.owner.close();
    assert.ok(f.fields.every(field => field.disposed === 1));
  }
});

test('reference owners drain and dispose on map errors, timeout, close and discarded encoding', async () => {
  for (const mode of ['map-error', 'timeout', 'close', 'discard', 'unsubmitted-close']) {
    const f = fixture({ deferredMaps: true }), pending = f.owner.request();
    assert.equal(f.owner.encode(referenceArgs(f)), true);
    if (mode === 'discard' || mode === 'unsubmitted-close') {
      if (mode === 'discard') f.owner.abortUnsubmitted(); else await f.owner.close();
      await assert.rejects(pending);
    } else {
      f.submit(); await tick();
      let closing;
      if (mode === 'close') { closing = f.owner.close(); await assert.rejects(pending, /closed/); }
      if (mode === 'map-error') f.buffers[0].gate.reject(Error('map failed'));
      if (mode === 'timeout') [...f.timers.values()][0]();
      else {
        await tick(); assert.ok(f.fields.every(field => field.disposed === 0));
        f.buffers.forEach(buffer => buffer.gate.resolve());
      }
      await assert.rejects(pending); if (closing) await closing;
    }
    await f.owner.close();
    assert.equal(f.fields.length, 2); assert.ok(f.fields.every(field => field.disposed === 1));
    assert.ok(f.buffers.every(buffer => buffer.destroyed === 1));
    assert.ok(f.textures.every(texture => texture.destroyed === 1));
  }
});

test('partial reference construction cleans up; either encoding failure waits for submission drain', async () => {
  const partial = fixture({ constructionFailure: 2 }), first = partial.owner.request();
  assert.equal(partial.owner.encode(referenceArgs(partial)), false);
  await assert.rejects(first, /construction failed/); await partial.owner.close();
  assert.equal(partial.fields[0].disposed, 1);
  assert.ok(partial.textures.every(texture => texture.destroyed === 1));
  for (const fieldFailure of [1, 2]) {
    const f = fixture({ fieldFailure, deferredDrain: true }), pending = f.owner.request();
    assert.equal(f.owner.encode(referenceArgs(f)), false); await assert.rejects(pending, /encoding failed/);
    f.submit(); const closing = f.owner.close(); await tick();
    assert.ok(f.events.some(event => event[0] === 'drain'));
    assert.ok(f.fields.every(field => field.disposed === 0));
    f.drain.resolve(); await closing;
    assert.ok(f.fields.every(field => field.disposed === 1));
    assert.ok(f.textures.every(texture => texture.destroyed === 1));
  }
});
test('construction/partial encoding failures are contained; referenced resources wait for encoder discard', async () => {
  const binding = fixture({ bindingFailure: true }), first = binding.owner.request();
  assert.equal(binding.owner.encode(binding.args), false); await assert.rejects(first, /binding failure/);
  assert.ok(binding.textures.every(t => t.destroyed === 1)); assert.ok(binding.buffers.every(b => b.destroyed === 1));
  await binding.owner.close();
  const f = fixture({ fieldFailure: true }), pending = f.owner.request();
  assert.equal(f.owner.encode(f.args), false); await assert.rejects(pending, /field encoding failed/);
  assert.ok(f.textures.every(t => t.destroyed === 0)); f.owner.abortUnsubmitted(Error('discarded encoder'));
  assert.ok(f.textures.every(t => t.destroyed === 1)); await f.owner.close();
});
