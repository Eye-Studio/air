import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createWebGPUFrameSkyField} from '../rhi/webgpu-frame-sky-field.mjs';

const h = await loadRayTransport('glass');
const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {maxSpheres:1, worldGeometry:true,
  orbitalGeometry:false, primaryWater:false, globalRelief:false, cloudTransport:false, lineLighting:false, pruneStageFunctions:false});
const descriptor = (step = 0) => ({enabled:true, indirectEnabled:true, atmosphereEnabled:true, sunEnabled:true,
  bodyId:'earth', modelRevision:'frame-v1', bodyCenter:[1e9,-6371000,2e9], radius:6371000,
  anchor:[1e9 + step/100,0.013,2e9], east:[1,0,0], up:[0,1,0], north:[0,0,1],
  sunDirection:[Math.sin(step/100),Math.cos(step/100),0], sunIntensity:36,
  atmosphereDensity:1, atmosphereThickness:1, resolution:[64,32]});
const deferred = () => {let resolve, reject; const promise = new Promise((a,b) => {resolve=a; reject=b;}); return {promise,resolve,reject};};
const turn = () => new Promise(resolve => setImmediate(resolve));
function mock({maxResources = 3, compiler = async () => ({}), packInput} = {}) {
  const resources = [], events = [], fence = deferred(), lost = deferred(); let waits = 0, compiles = 0;
  const resource = specification => {
    const r = {specification, destroyed:0, destroy() {this.destroyed++;}, createView() {return {texture:this};}};
    resources.push(r); return r;
  };
  const device = {lost:lost.promise,
    queue:{writeBuffer(buffer, offset, data) {buffer.data = new Float32Array(data); events.push('upload');},
      onSubmittedWorkDone() {waits++; return fence.promise;}},
    createBuffer:resource, createTexture:resource,
    createBindGroupLayout:specification => ({specification}), createPipelineLayout:specification => ({specification}),
    createBindGroup:specification => ({specification}),
  };
  const owner = createWebGPUFrameSkyField({device, canonical, maxResources, revision:'frame-v1',
    packInput,
    capabilities:{worldGeometry:true, globalRelief:false, cloudTransport:false},
    selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource,
    compile:request => {compiles++; return compiler(request);}});
  const encoder = (fail = false) => ({beginComputePass() {events.push('bake'); return {
    setPipeline() {if (fail) throw Error('partial encode');}, setBindGroup() {}, dispatchWorkgroups() {events.push('dispatch');}, end() {events.push('end');},
  };}});
  const stage = (step = 0, extra = {}) => owner.stage({descriptor:descriptor(step), renderOrigin:[1e9,0,2e9], maxDistance:0.001, ...extra});
  return {owner, stage, resources, events, fence, lost, encoder, waits:() => waits, compiles:() => compiles};
}
test.before(() => {
  globalThis.GPUShaderStage = {COMPUTE:4}; globalThis.GPUBufferUsage = {UNIFORM:64, COPY_DST:8, STORAGE:128};
  globalThis.GPUTextureUsage = {STORAGE_BINDING:8, TEXTURE_BINDING:4};
});
test.after(() => {delete globalThis.GPUShaderStage; delete globalThis.GPUBufferUsage; delete globalThis.GPUTextureUsage;});

test('frame sky preparation is explicit, latched and never allocates disabled/unprepared features', async () => {
  const m = mock(); assert.equal(m.stage(), null); assert.equal(m.resources.length, 0);
  await Promise.all([m.owner.prepare(), m.owner.prepare()]); assert.equal(m.compiles(), 1);
  assert.equal(m.stage(0, {descriptor:{enabled:false, indirectEnabled:true, atmosphereEnabled:true}}), null);
  assert.equal(m.resources.length, 0); await m.owner.dispose();
  const failed = mock({compiler:async () => {throw Error('compile rejected');}});
  await assert.rejects(failed.owner.prepare(), /compile rejected/);
  await assert.rejects(failed.owner.prepare(), /compile rejected/); assert.equal(failed.compiles(), 1);
  assert.equal(failed.stage(), null); await failed.owner.dispose();
});

test('changing Sun/anchor frames encode before consumption without CPU fences and respect in-flight capacity', async () => {
  const m = mock(); await m.owner.prepare();
  const tickets = [];
  for (let step = 0; step < 3; step++) {
    const ticket = m.stage(step); assert.ok(ticket); tickets.push(ticket);
    assert.throws(() => ticket.bindGroup, /precede/);
    ticket.encode(m.encoder()); assert.equal(ticket.state, 'encoded');
    assert.equal(ticket.bindGroup, ticket.bindGroup, 'both eye consumers may share the same frame');
    m.events.push('consumer');
    assert.equal(ticket.configuration[0], Math.fround(descriptor(step).anchor[0] - 1e9));
  }
  assert.deepEqual(m.events.filter(event => event !== 'upload'),
    Array.from({length:3}, () => ['bake','dispatch','end','consumer']).flat());
  assert.equal(m.waits(), 0); assert.equal(m.stage(4), null);
  const completed = tickets.map(ticket => ticket.submitted()); await turn();
  assert.equal(m.waits(), 3); assert.equal(m.owner.status().liveTickets, 3);
  assert.ok(m.resources.every(resource => resource.destroyed === 0));
  m.fence.resolve(); await Promise.all(completed);
  assert.equal(m.owner.status().liveTickets, 0);
  assert.throws(() => tickets[0].bindGroup, /precede/, 'released frame bindings cannot be reacquired');
  const again = m.stage(5); assert.ok(again); assert.equal(m.owner.status().allocations, 3);
  again.abort(); await m.owner.dispose(); assert.ok(m.resources.every(resource => resource.destroyed === 1));
});

test('encoded and partial tickets cannot recycle until the caller discards exactly their encoder', async () => {
  const m = mock({maxResources:1}); await m.owner.prepare();
  let ticket = m.stage(); const encoder = m.encoder(); ticket.encode(encoder);
  assert.throws(() => ticket.abort(), /discarded encoder/);
  assert.throws(() => ticket.abort({discardedEncoder:{}}), /discarded encoder/);
  assert.equal(m.stage(1), null); ticket.abort({discardedEncoder:encoder});
  ticket = m.stage(1); const broken = m.encoder(true);
  assert.throws(() => ticket.encode(broken), /partial encode/); assert.equal(ticket.state, 'invalid');
  assert.throws(() => ticket.bindGroup, /precede/); assert.equal(m.stage(2), null);
  assert.throws(() => ticket.submitted(), /Only encoded/);
  ticket.abort({discardedEncoder:broken}); await m.owner.dispose();
});

test('a rejected fence quarantines encoded resources until device loss, then prevents further admission', async () => {
  const m = mock({maxResources:1}); await m.owner.prepare(); const ticket = m.stage(); ticket.encode(m.encoder());
  const completed = ticket.submitted(); m.fence.reject(Error('fence rejected')); await turn();
  assert.equal(m.owner.status().liveTickets, 1); assert.equal(m.stage(1), null);
  assert.ok(m.resources.every(resource => resource.destroyed === 0));
  m.lost.resolve({reason:'unknown'}); await assert.rejects(completed, /fence rejected/);
  await assert.rejects(m.owner.dispose(), /retirement failed/); assert.ok(m.resources.every(resource => resource.destroyed === 1));
});

test('resize and resource budgets are bounded, and disposal waits for discarded work', async () => {
  const m = mock({maxResources:1}); await m.owner.prepare();
  m.stage().abort(); const changed = {...descriptor(), resolution:[128,64]};
  const ticket = m.stage(0, {descriptor:changed}); assert.equal(m.owner.status().resources, 1);
  assert.equal(m.owner.status().retirements, 1);
  assert.throws(() => m.stage(0, {descriptor:{...descriptor(), resolution:[512,512]}}), /budget/);
  assert.throws(() => m.stage(0, {descriptor:{...descriptor(), modelRevision:'other'}}), /revision/);
  let disposed = false; const completion = m.owner.dispose().then(() => {disposed = true;}); await turn(); assert.equal(disposed, false);
  ticket.abort(); await completion; assert.ok(m.resources.every(resource => resource.destroyed === 1));
  assert.throws(() => m.stage(), /disposed/); await assert.rejects(m.owner.prepare(), /disposed/);
});

test('input admission rejects before resource allocation and malformed ABI cannot upload', async () => {
  const absent=mock({packInput:()=>null});await absent.owner.prepare();
  assert.equal(absent.stage(),null);assert.equal(absent.resources.length,0);await absent.owner.dispose();
  for(const value of [new Float32Array(19),new Float32Array(20).fill(NaN),Array(20).fill(0)]) {
    const malformed=mock({packInput:()=>value});await malformed.owner.prepare();
    assert.throws(()=>malformed.stage(),/80-byte/);assert.equal(malformed.resources.length,0);await malformed.owner.dispose();
  }
});
