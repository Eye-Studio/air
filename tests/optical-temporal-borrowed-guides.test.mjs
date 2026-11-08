import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpticalTemporalResolveWGSL } from '../shaders/webgpu/optical-temporal-resolve.mjs';
import { createOpticalTemporalBorrowedGuidesWGSL } from '../shaders/webgpu/optical-temporal-borrowed-guides.mjs';
import { createWebGPUOpticalTemporalOwner } from '../rhi/webgpu-optical-temporal-owner.mjs';

globalThis.GPUShaderStage = { COMPUTE: 4 };
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2, COPY_SRC: 4 };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const frame = (generation, patch = {}) => ({ generation, viewId: 'mono', sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1, ...patch });
function fake() {
  const resources = [], borrowed = [], writes = [], modules = [], fences = [], loss = deferred(); let manual = false;
  const texture = (format, width = 4, height = 3) => {
    const t = { format, width, height, usage: 7, destroyed: 0, createView() { return { texture: this }; }, destroy() { this.destroyed++; } };
    borrowed.push(t); return t;
  };
  const device = { lost: loss.promise, limits: { maxTextureDimension2D: 4096 }, queue: {
    writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, bytes: Uint8Array.from(data) }); },
    submit() {}, onSubmittedWorkDone() { if (!manual) return Promise.resolve(); const d = deferred(); fences.push(d); return d.promise; },
  }, createTexture(d) { const t = texture(d.format, ...d.size); borrowed.pop(); resources.push(t); return t; },
  createBuffer(d) { const b = { ...d, destroyed: 0, destroy() { this.destroyed++; } }; resources.push(b); return b; },
  createShaderModule(d) { modules.push(d); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
  createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; }, createBindGroup(d) { return d; },
  async createComputePipelineAsync(d) { return d; } };
  const encoder = () => ({ passes: [], beginComputePass() {
    const p = { setPipeline(v) { this.pipeline = v; }, setBindGroup(i, v) { assert.equal(i, 0); this.group = v; },
      dispatchWorkgroups(...v) { this.dispatch = v; }, end() { this.ended = true; } };
    this.passes.push(p); return p;
  } });
  const inputs = (guide = texture('rgba32float'), normal = texture('rgba16float'),
    previousGuide = texture('rgba32float'), previousNormal = texture('rgba16float')) => ({ guide, normal, previousGuide, previousNormal,
    sample: texture('rgba16float'), motion: texture('rgba16float'), reactive: texture('rgba8unorm') });
  return { device, resources, borrowed, writes, modules, fences, texture, encoder, inputs,
    manual() { manual = true; }, auto() { manual = false; },
    async settle() { fences.splice(0).forEach(f => f.resolve()); await tick(); },
    async lose() { loss.resolve({ reason: 'destroyed' }); await tick(); } };
}
const make = (f, extra = {}) => createWebGPUOpticalTemporalOwner({ device: f.device, guideHistory: 'borrowed', ...extra });
async function ready(f, extra) { const o = make(f, extra); await o.prepare({ enabled: true }); await o.configure({ width: 4, height: 3 }); return o; }
function encode(o, f, generation, inputs = f.inputs(), patch = {}) {
  const encoder = f.encoder(), ticket = o.encode({ encoder, frame: frame(generation, patch), inputs,
    supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false }); return { encoder, ticket, inputs };
}
const binding = (encoded, n) => encoded.encoder.passes[0].group.entries.find(e => e.binding === n)?.resource.texture;
async function submit(f, t) { f.device.queue.submit([]); const p = t.afterSubmit(Promise.resolve(null)); await f.settle(); await p; }

test('scoped shader deletes only redundant guide/normal copy declarations, dimensions and stores', () => {
  const original = createOpticalTemporalResolveWGSL(); let expected = original;
  for (const line of [
    '@group(0) @binding(11) var nextGuide:texture_storage_2d<rgba32float,write>;\n',
    '@group(0) @binding(12) var nextNormal:texture_storage_2d<rgba16float,write>;\n',
    '    any(textureDimensions(nextGuide)!=dims)||any(textureDimensions(nextNormal)!=dims)||\n',
    '  textureStore(nextGuide,p,select(vec4f(0.0),g,good));\n',
    '  textureStore(nextNormal,p,select(vec4f(0.0),n,good));\n',
  ]) { assert.equal(expected.split(line).length, 2); expected = expected.replace(line, ''); }
  assert.equal(createOpticalTemporalBorrowedGuidesWGSL(), expected);
  assert.equal(createOpticalTemporalResolveWGSL(), original);
  assert.doesNotMatch(expected, /nextGuide|nextNormal/);
  assert.match(expected, /textureStore\(nextMean,p,result\)/);
  assert.match(expected, /textureStore\(nextReactive,p,vec4f\(select\(0\.0,1\.0,rejected\)/);
  assert.ok(expected.indexOf('if(!(r<=0.0)){continue;}') < expected.indexOf('let old=textureLoad(previousGuide'));
  assert.match(expected, /mean\.w<1\.0/); // Bad samples still cannot admit raw borrowed guides.
});

test('owned default preserves canonical WGSL/layout/payload; invalid modes reject', async () => {
  const f = fake(), o = createWebGPUOpticalTemporalOwner({ device: f.device });
  await o.prepare({ enabled: true }); await o.configure({ width: 4, height: 3 });
  assert.equal(f.modules[0].code, createOpticalTemporalResolveWGSL()); assert.equal(o.getStatus().guideHistory, 'owned');
  assert.equal(o.getStatus().retainedBytes, 96 * 12); assert.equal(f.resources.length, 9);
  const e = encode(o, f, 1); assert.deepEqual(e.encoder.passes[0].group.entries.map(v => v.binding), Array.from({ length: 14 }, (_, i) => i));
  e.ticket.discard(); await o.dispose();
  for (const guideHistory of [null, true, false, 0, 'external', '', {}]) assert.throws(() => make(f, { guideHistory }), /guideHistory/);
});

test('borrowed payload is 48B/pixel and only original-numbered mean/reactive outputs remain', async () => {
  const f = fake(), o = await ready(f, { maxRetainedBytes: 48 * 12 + 3 * 32 });
  assert.equal(o.getStatus().retainedBytes, 48 * 12); assert.equal(f.resources.length, 5);
  const e = encode(o, f, 1);
  assert.equal(f.modules[0].code, createOpticalTemporalBorrowedGuidesWGSL());
  assert.deepEqual(e.encoder.passes[0].group.entries.map(v => v.binding), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13]);
  const layout = e.encoder.passes[0].pipeline.layout.bindGroupLayouts[0];
  assert.deepEqual(layout.entries.filter(v => v.storageTexture).map(v => [v.binding, v.storageTexture.format]), [[10, 'rgba32float'], [13, 'rgba8unorm']]);
  assert.equal(binding(e, 7), e.inputs.previousGuide); assert.equal(binding(e, 8), e.inputs.previousNormal);
  assert.equal(e.encoder.passes.length, 2); assert.ok(e.encoder.passes.every(p => p.ended));
  assert.equal(o.getStatus().retainedBytes, 48 * 12 + 32);
  e.ticket.discard(); await o.dispose(); assert.ok(f.borrowed.every(t => t.destroyed === 0));
  assert.ok(f.resources.every(t => t.destroyed === 1));
  const g = fake(), insufficient = make(g, { maxRetainedBytes: 48 * 12 + 3 * 32 - 1 });
  await insufficient.prepare({ enabled: true }); await assert.rejects(insufficient.configure({ width: 4, height: 3 }), /budget/);
  assert.equal(g.resources.length, 0); await insufficient.dispose();
});

test('compatible history requires last submitted texture references, not arbitrary labels', async () => {
  const f = fake(), o = await ready(f), first = encode(o, f, 1);
  assert.equal(first.ticket.historyValid, false); await submit(f, first.ticket);
  const wrong = f.inputs(); let writes = f.writes.length;
  assert.throws(() => encode(o, f, 2, wrong), /last submitted/); assert.equal(f.writes.length, writes);
  const nextInputs = f.inputs(undefined, undefined, first.inputs.guide, first.inputs.normal);
  const second = encode(o, f, 2, nextInputs); assert.equal(second.ticket.historyValid, true);
  // Changing the caller object after encode must not change the committed snapshot.
  const currentGuide = nextInputs.guide, currentNormal = nextInputs.normal;
  nextInputs.guide = wrong.guide; nextInputs.normal = wrong.normal;
  await submit(f, second.ticket);
  const third = encode(o, f, 3, f.inputs(undefined, undefined, currentGuide, currentNormal));
  assert.equal(third.ticket.historyValid, true); third.ticket.discard(); await o.dispose();
  assert.ok(f.borrowed.every(t => t.destroyed === 0));
});

test('discard and epoch/generation cuts allow distinct fallback pairs without committing abandoned references', async () => {
  const f = fake(), o = await ready(f); await submit(f, encode(o, f, 1).ticket);
  const cut = encode(o, f, 2, f.inputs(), { opticsEpoch: 2 }); assert.equal(cut.ticket.historyValid, false);
  cut.ticket.discard(); assert.equal(o.getStatus().previousGeneration, null);
  const retry = encode(o, f, 2); assert.equal(retry.ticket.historyValid, false); await submit(f, retry.ticket);
  const gap = encode(o, f, 4); assert.equal(gap.ticket.historyValid, false); gap.ticket.discard();
  await o.prepare({ enabled: false }); await o.prepare({ enabled: true }); await o.configure({ width: 4, height: 3 });
  assert.throws(() => encode(o, f, 2), /increase/);
  const afterOff = encode(o, f, 3); assert.equal(afterOff.ticket.historyValid, false); afterOff.ticket.discard(); await o.dispose();
});

test('three queued frames alternate borrowed pairs with fenced uniform reuse and no guide destruction', async () => {
  const f = fake(), o = await ready(f), pairA = [f.texture('rgba32float'), f.texture('rgba16float')], pairB = [f.texture('rgba32float'), f.texture('rgba16float')];
  f.manual(); const pending = [];
  for (let i = 0; i < 3; i++) {
    const current = i % 2 ? pairB : pairA, prior = i % 2 ? pairA : pairB;
    const e = encode(o, f, i + 1, f.inputs(...current, ...prior));
    assert.equal(e.ticket.historyValid, i > 0); assert.equal(binding(e, 7), prior[0]);
    f.device.queue.submit([]); pending.push(e.ticket.afterSubmit(Promise.resolve(null)));
  }
  assert.equal(o.getStatus().inFlight, 3); assert.equal(o.getStatus().retainedBytes, 48 * 12 + 96);
  const writes = f.writes.length;
  assert.throws(() => encode(o, f, 4, f.inputs(...pairB, ...pairA)), /in-flight/); assert.equal(f.writes.length, writes);
  assert.equal(new Set(f.writes.map(w => w.buffer)).size, 3);
  await f.settle(); await Promise.all(pending);
  const fourth = encode(o, f, 4, f.inputs(...pairB, ...pairA)); assert.equal(f.writes.at(-1).buffer, f.writes[0].buffer);
  fourth.ticket.discard(); const disposal = o.dispose(); assert.ok(f.resources.every(r => r.destroyed === 0));
  await f.settle(); await disposal;
  assert.ok(f.resources.every(r => r.destroyed === 1)); assert.ok(f.borrowed.every(r => r.destroyed === 0));
});

test('all borrowed formats, extents, aliases and own-history targets reject before upload/pass creation', async () => {
  const f = fake(), o = await ready(f), e = encode(o, f, 1); e.ticket.discard();
  const mutations = [i => { delete i.previousGuide; }, i => { i.previousNormal.format = 'rgba32float'; },
    i => { i.previousGuide.width = 5; }, i => { i.previousNormal.usage = 0; },
    i => { i.previousGuide.sampleCount = 4; }, i => { i.previousNormal.depthOrArrayLayers = 2; },
    i => { i.previousGuide.dimension = '3d'; }, i => { i.previousGuide = i.guide; }, i => { i.previousNormal = i.normal; },
    i => { i.previousGuide = e.ticket.mean; }];
  for (const mutate of mutations) {
    const inputs = f.inputs(), encoder = f.encoder(); mutate(inputs); const n = f.writes.length;
    assert.throws(() => o.encode({ encoder, inputs, frame: frame(1), supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false }));
    assert.equal(encoder.passes.length, 0); assert.equal(f.writes.length, n);
  }
  await o.dispose();
});

test('failed submission validation latches borrowed history; actual loss cleans only owned payload', async () => {
  const f = fake(), o = await ready(f), e = encode(o, f, 1); f.manual();
  const done = e.ticket.afterSubmit(Promise.resolve(Error('mock validation failed')));
  const rejected = assert.rejects(done, /validation failed/); await f.settle(); await rejected;
  assert.throws(() => encode(o, f, 2, f.inputs(undefined, undefined, e.inputs.guide, e.inputs.normal)), /unavailable/);
  assert.ok(f.resources.every(r => r.destroyed === 0)); await f.lose();
  assert.ok(f.resources.every(r => r.destroyed === 1)); assert.ok(f.borrowed.every(r => r.destroyed === 0));
  assert.equal(o.getStatus().retainedBytes, 0); await f.settle();
});
