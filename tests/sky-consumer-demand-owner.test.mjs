import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createSkyConsumerDemandObserver } from '../rhi/sky-consumer-demand.mjs';

function setup({ hold = false, rejectMap = false, kind = 'specular' } = {}) {
  const buffers = [], events = [];
  let release;
  const wait = hold ? new Promise(resolve => { release = resolve; }) : Promise.resolve();
  const runtime = { layout: {}, pipeline: {}, kind };
  const device = { limits: {}, createBindGroup: d => d, createBuffer(d) {
    const bytes = new ArrayBuffer(d.size);
    const b = { d, bytes, mapState: d.mappedAtCreation ? 'mapped' : 'unmapped', destroys: 0,
      getMappedRange() { assert.equal(this.mapState, 'mapped'); return bytes; },
      unmap() { this.mapState = 'unmapped'; },
      async mapAsync() { await wait; if (rejectMap) throw Error('map lost'); this.mapState = 'mapped'; },
      destroy() { this.destroys++; } };
    buffers.push(b); return b;
  } };
  const encoder = { clearBuffer(b) { events.push('clear'); new Uint8Array(b.bytes).fill(0); },
    copyBufferToBuffer(a, ao, b, bo, n) { events.push('copy'); new Uint8Array(b.bytes, bo, n).set(new Uint8Array(a.bytes, ao, n)); } };
  const owner = createSkyConsumerDemandObserver({ device, runtime });
  const begin = (overrides = {}) => owner.begin({ encoder, frame: 7, viewSlot: 1, viewWidth: 5, viewHeight: 3,
    bankKey: 'clear-dry-point-v3:abcdef', ...overrides });
  const tiles = [{ width: 3, height: 3 }, { width: 2, height: 3 }], plan = { width: 5, height: 3, tiles };
  const pass = { setPipeline(p) { assert.equal(p, runtime.pipeline); }, setBindGroup(i, group) { this.group = group; },
    dispatchWorkgroups(n) {
      const count = new Uint32Array(this.group.entries[0].resource.buffer.bytes)[0];
      assert.equal(n, Math.ceil(count / 64));
      const words = new Uint32Array(this.group.entries[2].resource.buffer.bytes);
      words[0] += count; words[1] += 2; words[2] += 1;
      events.push('scan');
    } };
  const encode = (observation, tileIndex, override = {}) => observation.stageObserver.encode({ pass, scratch: {}, plan,
    tile: tiles[tileIndex], tileIndex, slot: 1, ...override });
  return { owner, begin, encode, encoder, buffers, events, release, plan };
}

test('counts all tiles before scratch reuse; stamps one exact view and maps asynchronously', async () => {
  const s = setup({ hold: true }), a = s.begin();
  s.encode(a, 0); s.encode(a, 1); a.seal(s.encoder);
  assert.deepEqual(s.events, ['clear', 'scan', 'scan', 'copy']);
  const result = a.afterSubmit();
  assert.equal(s.owner.getStatus().state, 'submitted'); assert.equal(s.begin(), null);
  assert.ok(s.buffers.every(b => b.destroys === 0));
  s.release();
  assert.deepEqual(await result, { frame: 7, viewSlot: 1, viewWidth: 5, viewHeight: 3, viewOffsetX: 0,
    bankKey: 'clear-dry-point-v3:abcdef', pixels: 15, eligible: 4, sky: 2, surface: 2 });
  assert.ok(s.buffers.every(b => b.destroys === 1)); assert.equal(s.owner.getStatus().state, 'idle');
  await s.owner.dispose();
});

test('concurrent disposal callers share actual pending resource retirement', async () => {
  const s = setup({hold:true}), a=s.begin();s.encode(a,0);s.encode(a,1);a.seal(s.encoder);
  const submitted=a.afterSubmit(),first=s.owner.dispose(),second=s.owner.dispose();
  assert.equal(first,second);let retired=false;second.then(()=>{retired=true;});
  await Promise.resolve();assert.equal(retired,false);assert.ok(s.buffers.every(b=>b.destroys===0));
  s.release();await submitted;await second;assert.equal(retired,true);
  assert.ok(s.buffers.every(b=>b.destroys===1));
});

test('missing/reordered/mismatched tiles fail closed rather than returning plausible partial counts', () => {
  for (const corrupt of [s => s.encode(s.a, 1), s => s.encode(s.a, 0, { slot: 0 }),
    s => s.encode(s.a, 0, { plan: { ...s.plan, width: 6 } }), s => s.a.seal(s.encoder)]) {
    const s = setup(); s.a = s.begin(); assert.throws(() => corrupt(s));
    assert.equal(s.owner.getStatus().state, 'failed');
    s.a.abortUnsubmitted(); assert.ok(s.buffers.every(b => b.destroys === 1)); assert.throws(() => s.begin());
  }
});

test('primary scanner binds the texture and immutable stereo offset, with full-view coverage only', async () => {
  const s=setup({kind:'primary'});s.plan.tiles.splice(0,2,{width:5,height:3});
  const a=s.begin({viewOffsetX:8});s.encode(a,0);a.seal(s.encoder);
  const uniform=s.buffers.find(b=>b.d.label==='sky-demand-tile');
  assert.deepEqual([...new Uint32Array(uniform.bytes)],[15,5,8,0]);
  const result=await a.afterSubmit();assert.equal(result.viewOffsetX,8);await s.owner.dispose();
  const t=setup({kind:'primary'}),b=t.begin();
  assert.throws(()=>t.encode(b,0),/full current view/);b.abortUnsubmitted();
});

test('does not destroy resources belonging to an encoded but unsubmitted command buffer', async () => {
  const s = setup(), a = s.begin(); s.encode(a, 0);
  await assert.rejects(s.owner.dispose(), /Discard unsubmitted/);
  assert.ok(s.buffers.every(b => b.destroys === 0));
  a.abortUnsubmitted(); await s.owner.dispose();
  assert.ok(s.buffers.every(b => b.destroys === 1));
});

test('dispose drains a submitted map; rejected GPU/map errors latch without automatic retry', async () => {
  const s = setup({ hold: true, rejectMap: true }), a = s.begin();
  s.encode(a, 0); s.encode(a, 1); a.seal(s.encoder);
  const result = a.afterSubmit(); const rejected = assert.rejects(result, /map lost/);
  const disposed = s.owner.dispose(); assert.ok(s.buffers.every(b => b.destroys === 0));
  s.release(); await rejected; await disposed;
  assert.ok(s.buffers.every(b => b.destroys === 1)); assert.throws(() => s.begin(), /map lost|closed/);
});

test('corrupt readback, encoder mismatch and wrong submission ordering are rejected', async () => {
  const s = setup(), a = s.begin(); assert.throws(() => a.afterSubmit(), /submission order/);
  s.encode(a, 0); s.encode(a, 1); a.seal(s.encoder);
  new Uint32Array(s.buffers.find(b => b.d.label === 'sky-demand-readback').bytes)[3] = 1;
  await assert.rejects(a.afterSubmit(), /invalid sky/);
  const t = setup(), b = t.begin(); t.encode(b, 0); t.encode(b, 1);
  assert.throws(() => b.seal({}), /Incomplete/); b.abortUnsubmitted();
});

test('optional tile observer restores transport pipeline and all three original bindings', () => {
  const context = { window: {}, URLSearchParams, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js'])
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  const events = [];
  const device = { limits: {}, createBuffer: d => ({ getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() {} }),
    createBindGroup: d => d };
  const transport = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({ device,
    layouts: { write: {}, read: {} }, recordStride: 384, targetWidth: 5, targetHeight: 3,
    stages: [{ id: 'expand' }, { id: 'solar' }], label: 'specular' });
  let pipeline, groups = new Map();
  const pass = { setPipeline(p) { pipeline = p; }, setBindGroup(i, g) { groups.set(i, g); },
    dispatchWorkgroups() { events.push({ pipeline, groups: new Map(groups) }); }, end() {} };
  const encoder = { beginComputePass: () => pass }, scene = {}, effects = {};
  transport.encode(encoder, { expand: 'expand', solar: 'solar' }, scene, effects, 5, 3, 0, {
    stageObserver: { stageId: 'expand', encode({ pass, tileIndex, scratch }) {
      assert.equal(tileIndex, 0); assert.ok(scratch);
      pass.setPipeline('observer'); pass.setBindGroup(0, 'changed'); pass.setBindGroup(2, 'changed');
      pass.dispatchWorkgroups();
    } },
  });
  assert.deepEqual(events.map(e => e.pipeline), ['expand', 'observer', 'solar']);
  assert.equal(events[2].groups.get(0), scene); assert.equal(events[2].groups.get(1), effects);
  assert.notEqual(events[2].groups.get(2), 'changed'); transport.dispose();
});
