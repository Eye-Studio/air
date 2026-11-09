import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createWebGPUPointSkyIndirect} from '../rhi/webgpu-point-sky-indirect.mjs';
import {packSkyRadianceFieldInput} from '../rhi/webgpu-sky-radiance-input.mjs';
import {createAdmittedSkyInputPacker} from '../rhi/webgpu-admitted-sky-input.mjs';

const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {maxSpheres:1, worldGeometry:true,
  globalRelief:true, primaryWater:false, orbitalGeometry:false, cloudTransport:false,
  lineLighting:false, pruneStageFunctions:false});
const sceneLayoutDescriptor = {entries:[{binding:0, visibility:4, buffer:{type:'uniform', minBindingSize:512}},
  ...[16, 18].map(binding => ({binding, visibility:4, buffer:{type:'read-only-storage', minBindingSize:512}}))]};
const descriptor = {enabled:true, indirectEnabled:true, atmosphereEnabled:true, sunEnabled:true,
  modelRevision:'test-v1', bodyId:'earth', bodyCenter:[0, -6371000, 0], radius:6371000, anchor:[0, 10, 0],
  east:[1, 0, 0], up:[0, 1, 0], north:[0, 0, 1], sunDirection:[Math.SQRT1_2, Math.SQRT1_2, 0],
  sunIntensity:36, atmosphereDensity:1, atmosphereThickness:1, resolution:[64, 32]};
const deferred = () => {let resolve, reject;const promise = new Promise((a, b) => {resolve = a;reject = b;});return {promise, resolve, reject};};
const turn = () => new Promise(resolve => setImmediate(resolve));
const pack = (s, o, d, ready) => {
  const data = packSkyRadianceFieldInput(s, o, d, ready);
  data[3] = .1;data[7] = .9;data[11] = s.atmosphereDensity;data[15] = s.atmosphereThickness;
  data[18] = -4;data[19] = 4;return data;
};
test.before(() => {
  globalThis.GPUShaderStage = {COMPUTE:4};
  globalThis.GPUBufferUsage = {UNIFORM:64, STORAGE:128, COPY_DST:8, COPY_SRC:4};
  globalThis.GPUTextureUsage = {STORAGE_BINDING:8, TEXTURE_BINDING:4, COPY_SRC:1, COPY_DST:2};
});
test.after(() => {delete globalThis.GPUShaderStage;delete globalThis.GPUBufferUsage;delete globalThis.GPUTextureUsage;});

function frameFor(s = descriptor, origin = [0, 0, 0]) {
  const frame = new Float32Array(128);
  frame.set(s.sunDirection, 40);frame[43] = s.sunIntensity;frame[44] = Number(s.sunEnabled);
  frame[46] = Number(s.atmosphereEnabled);frame[47] = s.atmosphereDensity;frame[48] = s.atmosphereThickness;
  frame.set(s.bodyCenter.map((v, i) => v - origin[i]), 56);frame.set(origin, 60);frame[89] = s.radius;
  frame[59] = 10;return frame;
}

function fixture(options = {}) {
  const fence = deferred(), lost = deferred(), resources = [], compiles = [], writes = [], events = [];
  const make = spec => {
    const r = {spec, destroyed:0, destroy() {this.destroyed++;}, createView:() => ({r})};resources.push(r);return r;
  };
  const device = {lost:lost.promise, queue:{writeBuffer(buffer, offset, data) {writes.push({buffer, data:data.slice()});},
    onSubmittedWorkDone:options.fence ?? (() => fence.promise)}, createBuffer:make, createTexture:make,
    createBindGroupLayout:spec => ({spec}), createPipelineLayout:spec => ({spec}),
    createBindGroup(spec) {if (options.failGroup?.(spec)) throw Error('consumer group failed');return {spec};}};
  const args = {device, canonical, selector, sceneLayout:{scene:true}, sceneLayoutDescriptor,
    indirectLayout:{indirect:true}, indirectLayoutDescriptor:{entries:[]}, bodyRadius:6371000,
    maxResources:options.maxResources ?? 3, packInput:options.packInput ?? pack,
    compile:async request => {compiles.push(request);await options.compile?.(request);return {entry:request.entryPoint};}};
  const owner = createWebGPUPointSkyIndirect(args);
  const geometry = {terrain:{buffer:{terrain:true}, epoch:Object.freeze({})}, relief:{buffer:{relief:true}, epoch:Object.freeze({})}};
  const encoder = fail => ({clearBuffer() {}, copyBufferToBuffer() {}, copyBufferToTexture() {},
    beginComputePass({label}) {
      events.push(label);if (fail === label) throw Error('partial encode ' + label);
      return {setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {}};
    }});
  const encode = (e, extra = {}) => owner.encode({encoder:e, descriptor, renderOrigin:[0, 0, 0],
    maxDistance:16, uniforms:frameFor(), geometry, sceneGroup:{}, indirectGroup:{}, groupsX:2, groupsY:3, ...extra});
  return {owner, args, encode, encoder, geometry, resources, compiles, writes, events, fence, lost};
}

test('required trusted policy; lazy actual graph preparation includes complete compiler descriptors', async () => {
  const m = fixture();assert.throws(() => createWebGPUPointSkyIndirect({...m.args, packInput:undefined}), /trusted packInput/);
  assert.equal(m.encode(m.encoder()), false);assert.equal(m.compiles.length, 0);assert.equal(m.resources.length, 0);
  await Promise.all([m.owner.prepare(), m.owner.prepare()]);assert.equal(m.compiles.length, 5);
  for (const c of m.compiles) {assert.ok(c.code.includes('fn ' + c.entryPoint));assert.ok(c.bindGroups.length >= 3);assert.ok(c.layout);}
  const consumer = m.compiles.at(-1);assert.equal(consumer.entryPoint, 'indirectMain');
  assert.deepEqual(consumer.bindGroups.slice(0, 2), [sceneLayoutDescriptor, {entries:[]}]);
  assert.equal(consumer.bindGroups[2].entries[1].buffer.minBindingSize, 80);
  await m.owner.dispose();
});

test('producer precedes consumer, pending and in-flight slots never overwrite; bounded domain allocations reuse', async () => {
  const m = fixture({maxResources:2});await m.owner.prepare();const e = m.encoder();
  assert.equal(m.encode(e), true);assert.equal(m.encode(e), true);
  assert.deepEqual(m.events.slice(0, 6), ['point-sky-firstGather', 'point-sky-firstRoot', 'point-sky-volumeGather',
    'point-sky-volumeRoot', 'point-sky-resolve', 'pro-indirect-point-sky']);
  const count = m.resources.length, writes = m.writes.length;
  assert.equal(m.encode(e), false);assert.equal(m.resources.length, count);assert.equal(m.writes.length, writes);
  await assert.rejects(m.owner.dispose(), /Submit or discard/);
  const done = m.owner.afterSubmit(e);assert.equal(m.encode(m.encoder()), false);assert.equal(m.owner.status().busySlots, 2);
  m.fence.resolve();await done;assert.equal(m.owner.status().liveTickets, 0);
  const next = m.encoder();assert.equal(m.encode(next), true);assert.equal(m.resources.length, count);
  m.owner.discard(next);assert.equal(m.resources.filter(r => r.spec.size === 80).length, 2);
  await m.owner.dispose();assert.ok(m.resources.every(r => r.destroyed === 1));
});

test('producer null capacity is canonical fallback, without allocating a consumer domain', async () => {
  const m = fixture();await m.owner.prepare();const e = m.encoder();assert.equal(m.encode(e), true);
  const count = m.resources.length, writes = m.writes.length;
  assert.equal(m.encode(m.encoder()), false, 'unsubmitted geometry cannot cross encoders');
  assert.equal(m.resources.length, count);assert.equal(m.writes.length, writes);assert.equal(m.owner.status().liveTickets, 1);
  m.owner.discard(e);await m.owner.dispose();
});

test('scene storage epoch changes rebuild exact geometry; pinned geometry capacity fails closed', async () => {
  const m = fixture({maxResources:2});await m.owner.prepare();const e = m.encoder();m.encode(e);
  const changed = {...m.geometry, terrain:{...m.geometry.terrain, epoch:Object.freeze({next:1})}};
  assert.equal(m.encode(e, {geometry:changed}), true);assert.equal(m.owner.status().producer.geometryBuilds, 2);
  const writes = m.writes.length;assert.equal(m.encode(e, {geometry:changed}), false);assert.equal(m.writes.length, writes);
  m.owner.discard(e);await m.owner.dispose();
});

test('geometry is the exact sceneBuffers snapshot shape, not a copied scene packet', async () => {
  const m = fixture();await m.owner.prepare();
  for (const geometry of [{terrain:m.geometry.terrain}, {...m.geometry, copied:true},
    {...m.geometry, terrain:{buffer:m.geometry.terrain.buffer}},
    {...m.geometry, relief:{...m.geometry.relief, data:new Float32Array(4)}}]) {
    assert.throws(() => m.encode(m.encoder(), {geometry}), /Exact sceneBuffers/);
    assert.equal(m.resources.length, 0);assert.equal(m.owner.status().pendingEncoders, 0);
  }
  await m.owner.dispose();
});

test('frame/cloud/enabled mismatches reject before policy or GPU allocation', async () => {
  let policies = 0;const m = fixture({packInput(...args) {policies++;return pack(...args);}});await m.owner.prepare();
  for (const i of [40, 41, 42, 43, 44, 46, 47, 48, 56, 57, 58, 60, 61, 62, 64, 89]) {
    const uniforms = frameFor();uniforms[i] += 1;assert.equal(m.encode(m.encoder(), {uniforms}), false, String(i));
  }
  for (const key of ['enabled', 'indirectEnabled', 'atmosphereEnabled'])
    assert.equal(m.encode(m.encoder(), {descriptor:{...descriptor, [key]:false}}), false);
  for (const cloud of [.25, .5, NaN]) {
    const uniforms = frameFor();uniforms[64] = cloud;assert.equal(m.encode(m.encoder(), {uniforms}), false);
  }
  assert.equal(policies, 0);assert.equal(m.resources.length, 0);await m.owner.dispose();
});

test('null policy and malformed/mismatched packets reject without allocations', async () => {
  let mutation = () => null;
  const m = fixture({packInput(...args) {const p = pack(...args);return mutation(p);}});await m.owner.prepare();
  assert.equal(m.encode(m.encoder()), false);
  for (const change of [p => p.subarray(0, 19), p => new Float64Array(p),
    ...[0, 4, 8, 12, 11, 15, 16].map(i => p => {p[i] += 1;return p;}),
    p => {p[1] = NaN;return p;}, p => {p[17] = 17;return p;}, p => {p[17] = -1;return p;},
    p => {p[3] = .95;return p;}, p => {p[7] = .2;return p;},
    p => {p[18] = 5;return p;}, p => {p[3] = -2;return p;}]) {
    mutation = change;assert.throws(() => m.encode(m.encoder()), /policy/);assert.equal(m.resources.length, 0);
  }
  await m.owner.dispose();
});

test('F64 anchor-origin config and 512B frame are snapshotted before trusted callback', async () => {
  const origin = [1e12, 0, -1e12], s = {...descriptor, anchor:[1e12 + .25, 10, -1e12 + .5]};
  const uniforms = frameFor(s, origin);uniforms[123] = 1234;
  const m = fixture({packInput(...args) {uniforms.fill(0);return pack(...args);}});await m.owner.prepare();
  const e = m.encoder();assert.equal(m.encode(e, {descriptor:s, renderOrigin:origin, uniforms}), true);
  const config = m.writes.find(w => w.data.byteLength === 64).data;
  assert.deepEqual([...config.slice(0, 3)], [.25, 10, .5]);
  const frames = m.writes.filter(w => w.data.byteLength === 512);assert.equal(frames.length, 2);
  assert.ok(frames.every(w => w.data[123] === 1234 && w.data[43] === 36));
  const domain = m.writes.find(w => w.data.byteLength === 80).data;assert.deepEqual([...domain.slice(0, 3)], [.25, 10, .5]);
  m.owner.discard(e);await m.owner.dispose();
});

test('existing admitted packer remains usable as an explicit policy (no relief qualification inferred)', async () => {
  const packInput = createAdmittedSkyInputPacker({capabilities:{worldGeometry:true, globalRelief:false, cloudTransport:false},
    qualification:{modelRevision:'test-v1', bodyId:'earth', radius:6371000, atmosphereDensity:1, atmosphereThickness:1,
      resolution:[64, 32], anchorAltitudeRange:[9, 11], radiusMeters:16, upOffsetRange:[-4, 4], sunElevationRange:[2, 89]}});
  const m = fixture({packInput});await m.owner.prepare();const e = m.encoder();assert.equal(m.encode(e), true);
  m.owner.discard(e);await m.owner.dispose();
});

for (const failure of ['point-sky-volumeRoot', 'pro-indirect-point-sky', 'group']) {
  test('partial ' + failure + ' retains discard marker, rejects submit and same-encoder retry', async () => {
    let fail = true;
    const m = fixture({failGroup:spec => failure === 'group' && fail && spec.entries.some(e => e.binding === 1 && e.resource.buffer?.spec?.size === 80)});
    await m.owner.prepare();const e = m.encoder(failure);
    assert.throws(() => m.encode(e), /partial encode|consumer group failed/);
    assert.equal(m.owner.status().pendingEncoders, 1);assert.equal(m.owner.status().busySlots, 1);
    assert.throws(() => m.owner.afterSubmit(e), /must be discarded/);
    assert.throws(() => m.encode(e), /no retry/);m.owner.discard(e);
    assert.equal(m.owner.status().liveTickets, 0);assert.equal(m.owner.status().producer.liveTickets, 0);
    assert.throws(() => m.encode(e), /no retry/);fail = false;
    const next = m.encoder();assert.equal(m.encode(next), true);m.owner.discard(next);await m.owner.dispose();
    assert.ok(m.resources.every(r => r.destroyed === 1));
  });
}

test('failed fences quarantine producer AND consumer until device loss; disposal drains both', async () => {
  const m = fixture();await m.owner.prepare();const e = m.encoder();m.encode(e);const done = m.owner.afterSubmit(e);
  m.fence.reject(Error('fence failed'));await turn();
  assert.equal(m.owner.status().ready, false);assert.equal(m.owner.status().busySlots, 1);
  assert.equal(m.encode(m.encoder()), false);const disposal = m.owner.dispose();
  assert.ok(m.resources.every(r => r.destroyed === 0));
  m.lost.resolve({reason:'destroyed'});await assert.rejects(done, /fence failed/);await assert.rejects(disposal, /retirement failed/);
  assert.ok(m.resources.every(r => r.destroyed === 1));assert.equal(m.owner.status().busySlots, 0);
});

test('one failed producer fence cannot release a consumer slot early', async () => {
  const bad = deferred(), good = deferred();let fences = 0;
  const m = fixture({fence:() => ++fences === 1 ? bad.promise : good.promise});await m.owner.prepare();
  const e = m.encoder();m.encode(e);const done = m.owner.afterSubmit(e);
  bad.reject(Error('producer fence failed'));good.resolve();await turn();
  assert.equal(m.owner.status().busySlots, 1);assert.equal(m.owner.status().ready, false);
  assert.equal(m.encode(m.encoder()), false);m.lost.resolve();await assert.rejects(done, /producer fence failed/);
  await assert.rejects(m.owner.dispose(), /retirement failed/);
});

test('loss without work forbids allocations and compilation', async () => {
  const m = fixture();m.lost.resolve();await turn();assert.equal(m.encode(m.encoder()), false);
  await assert.rejects(m.owner.prepare(), /lost/);await m.owner.dispose();assert.equal(m.compiles.length, 0);
});

for (const target of ['point-sky-firstGather', 'point-sky-indirect']) {
  test('disposal during preparation drains ' + target + ' without publishing readiness', async () => {
    const started = deferred(), gate = deferred();
    const m = fixture({compile:async request => {if (request.label === target) {started.resolve();await gate.promise;}}});
    const preparation = m.owner.prepare();await started.promise;const disposal = m.owner.dispose();gate.resolve();
    await assert.rejects(preparation, /disposed/);await disposal;
    assert.equal(m.owner.status().ready, false);assert.equal(m.encode(m.encoder()), false);assert.equal(m.resources.length, 0);
    if (target === 'point-sky-firstGather') assert.equal(m.compiles.length, 1, 'no later producer compilation after disposal');
    await assert.rejects(m.owner.prepare(), /disposed/);
  });
}

test('compile failure is latched, no implicit encode compile or retries', async () => {
  const m = fixture({compile() {throw Error('compile failed');}});
  await assert.rejects(m.owner.prepare(), /compile failed/);await assert.rejects(m.owner.prepare(), /compile failed/);
  assert.equal(m.compiles.length, 1);assert.equal(m.encode(m.encoder()), false);await m.owner.dispose();
});
