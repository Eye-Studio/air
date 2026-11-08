import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createOpticalReactiveSupport } from '../shaders/webgpu/optical-reactive-support.mjs';
import { prepareOpticalReactivePipelines, encodeOpticalReactiveSupport } from '../rhi/webgpu-optical-reactive.mjs';

globalThis.GPUShaderStage = { COMPUTE: 4 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2 };
globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2 };
const h = await loadRayTransport('glass');
function fake() {
  const calls = [], passes = [];
  const device = { limits: { maxTextureDimension2D: 16384, maxStorageBufferBindingSize: 128 * 1024 ** 2 },
    createShaderModule(d) { calls.push(['module', d]); return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; },
    async createComputePipelineAsync(d) { calls.push(['pipeline', d]); return d; },
    createBindGroup(d) { calls.push(['group', d]); return d; } };
  const encoder = { beginComputePass() {
    const p = { setPipeline(v) { this.pipeline = v; }, setBindGroup(i, v) { assert.equal(i, 0); this.group = v; },
      dispatchWorkgroups(...v) { this.workgroups = v; }, end() { this.ended = true; } };
    passes.push(p); return p;
  } };
  return { device, encoder, calls, passes };
}
const texture = (format, width = 17, height = 9) => ({ format, width, height, usage: 3,
  createView() { return { texture: this }; } });
function args(f, bank, flags = 26) {
  return { ...f, bank, plan: { frameBytes: new Uint8Array(new Uint32Array([0, 0, 17, 9, 3, 4, flags, 6]).buffer) },
    inputs: { guide: texture('rgba32float'), material: texture('rgba16float'), motion: texture('rgba16float'), normal: texture('rgba16float'),
      previousGuide: texture('rgba32float'), previousNormal: texture('rgba16float') },
    masks: Array.from({ length: 3 }, () => texture('rgba8unorm')),
    frameBuffer: { size: 32, usage: 1 }, tileBuffer: { size: 24, usage: 2 } };
}

test('horizontal bytes unchanged; vertical only ORs expanded tiles at the final store', () => {
  const original = h.ray.createRayDofReactiveDilateWGSL('vertical'), graph = createOpticalReactiveSupport({ h });
  assert.equal(graph.horizontal, h.ray.createRayDofReactiveDilateWGSL('horizontal'));
  const declaration = '@group(0) @binding(3) var<storage,read> opticalTransportTiles:array<u32>;\n';
  const insertion = `
  let opticalTileSize=(size+7u)/8u;
  let opticalWords=opticalTileSize.x*opticalTileSize.y;
  if(frame.params.w!=opticalWords||arrayLength(&opticalTransportTiles)<opticalWords){value=1u;}
  else {value|=select(0u,1u,opticalTransportTiles[(pixel.y/8u)*opticalTileSize.x+pixel.x/8u]!=0u);}
`;
  assert.ok(graph.vertical.startsWith(declaration));
  assert.equal(graph.vertical.slice(declaration.length).replace(insertion, ''), original);
  assert.ok(graph.vertical.indexOf('opticalTileSize=') > graph.vertical.indexOf('workgroupBarrier()'));
  assert.equal(graph.vertical.match(/opticalTileSize=/g).length, 1);
  assert.doesNotMatch(graph.seed, /opticalTransportTiles/);
  assert.throws(() => createOpticalReactiveSupport({ h: { ray: { createRayDofReactiveDilateWGSL: () => 'drift' } } }), /drift/);
});

test('seed validates explicit correspondence and packed normal; camera velocity never seeds transport', () => {
  const { seed } = createOpticalReactiveSupport({ h });
  assert.match(seed, /@binding\(4\) var normalIn:texture_2d<f32>/);
  assert.match(seed, /@binding\(5\) var previousGuide:texture_2d<f32>/);
  assert.match(seed, /@binding\(6\) var previousNormal:texture_2d<f32>/);
  assert.match(seed, /@binding\(7\) var maskOut:texture_storage_2d<rgba8unorm,write>/);
  assert.match(seed, /normal\.w!=0\.0/); assert.match(seed, /motion\.z!=1\.0/);
  assert.match(seed, /motion\.w>0\.5/); assert.match(seed, /normalLength<0\.9\|\|normalLength>1\.1/);
  assert.doesNotMatch(seed, /dot\(motion|motion\.x[<>=]|motion\.y[<>=]/);
  assert.match(seed, /position=vec2f\(id.xy\)-motion.xy/);
  assert.match(seed, /flags&~31u/); assert.match(seed, /\(flags&16u\)==0u/);
  assert.ok(seed.indexOf('textureDimensions(normalIn)') < seed.indexOf('textureLoad(normalIn'));
  assert.match(seed, /flags=frame\.params\.z/); assert.match(seed, /flags&8u.*guide\.w>=3\.0/);
  assert.doesNotMatch(seed, /if\s*\(\(flags&2u\)!=0u\)/);
  assert.match(seed, /reactive=reactive\|\|\(\(flags&4u\)!=0u&&material\.a>0\.0\)\|\|\(\(flags&2u\)!=0u&&\(flags&8u\)!=0u/);
});

test('actual seed transport expression rejects view-dependent reflection with zero screen motion and no casters', () => {
  const { seed } = createOpticalReactiveSupport({ h });
  const expression = seed.match(/reactive=reactive\|\|([^;]+);/);
  assert.ok(expression, 'Unique source transport expression');
  const js = expression[1].replace(/(\d+)u\b/g, '$1').replaceAll('material.a', 'reflectivity').replaceAll('guide.w', 'key');
  const evaluate = new Function('flags', 'reflectivity', 'key', `return Boolean(${js});`);
  for (const key of [0, 1, 2, 3]) {
    assert.equal(evaluate(4, .5, key), true);
    assert.equal(evaluate(4, 0, key), false);
    assert.equal(evaluate(0, .5, key), false);
  }
  assert.equal(evaluate(10, 0, 3), true); assert.equal(evaluate(10, 0, 2), false);
  assert.equal(evaluate(10, 0, 1), true, 'An unchanged character can receive a moving caster shadow');
  assert.equal(evaluate(10, 0, 0), false, 'Sky is not a finite shadow receiver');
  assert.equal(evaluate(16, 0, 1), false, 'Character key alone must not imply dynamic transport');
  assert.equal(evaluate(2, 0, 1), false, 'Nonplanar receiver invalidation requires its explicit flag');
});

test('all four positive reprojection taps validate depth, key, normal and direct CoC sign before dilation', () => {
  const { seed } = createOpticalReactiveSupport({ h });
  assert.match(seed, /for\(var y=0;y<2;y\+\+\)\{for\(var x=0;x<2;x\+\+\)/);
  assert.match(seed, /if\(weight<=0\.0\)\{continue;\}/);
  assert.match(seed, /if\(any\(q<vec2i\(0\)\)\|\|any\(q>=vec2i\(size\)\)\)\{reactive=true;continue;\}/);
  for (const name of ['previousGuide', 'previousNormal'])
    assert.ok(seed.indexOf(`textureDimensions(${name})`) < seed.indexOf(`textureLoad(${name}`));
  assert.doesNotMatch(seed, /old\.z\s*\*\s*guide\.z|guide\.z\s*\*\s*old\.z|break;/);
  const checks = [...seed.matchAll(/if\(([^{}]+)\)\{reactive=true;\}/g)].map(m => m[1])
    .filter(c => c.includes('old.'));
  assert.equal(checks.length, 2);
  const execute = new Function('old', 'oldN', 'guide', 'normal', 'oldLength', 'opticalFinite', 'abs', 'max', 'dot',
    `return (${checks.join(')||(')});`);
  const vec = (x, y, z, w) => ({ x, y, z, w, xyz: [x, y, z] });
  const guide = vec(4, 5, 2, 2), normal = vec(0, 0, 1, 0);
  const acceptedOld = vec(5, 5, 2, 2), finite = v => [v.x, v.y, v.z, v.w].every(x => Number.isFinite(x) && Math.abs(x) <= 1e30);
  const rejects = (old, oldN = normal, current = guide) => execute(old, oldN, current, normal,
    oldN.xyz.reduce((s, v) => s + v * v, 0), finite, Math.abs, Math.max,
    (a, b) => a.reduce((s, v, i) => s + v * b[i], 0));
  assert.equal(rejects(acceptedOld), false, 'Expected prior depth, not current depth');
  const mutations = [vec(4, 5, 2, 2), vec(5, 5, 2, 3), vec(0, 5, 2, 2), vec(5, -1, 2, 2),
    vec(5, 5, 2.6, 2), vec(NaN, 5, 2, 2)];
  for (const changed of mutations) for (let tap = 0; tap < 4; tap++) {
    const old = Array.from({ length: 4 }, (_, i) => i === tap ? changed : acceptedOld);
    assert.equal(old.some(v => rejects(v)), true, `tap ${tap}`);
  }
  assert.equal(rejects(acceptedOld, vec(1, 0, 0, 0)), true);
  assert.equal(rejects(acceptedOld, vec(0, 0, 1, 1)), true);
  assert.equal(rejects(acceptedOld, vec(0, 0, .5, 0)), true);
  assert.equal(rejects(vec(5, 5, -1e-30, 2), normal, vec(4, 5, 1e-30, 2)), true);
  assert.equal(rejects(vec(5, 5, 1e-30, 2), normal, vec(4, 5, -1e-30, 2)), true);
  assert.equal(rejects(vec(0, 0, 0, 0), vec(0, 0, 0, 0), vec(0, 0, 0, 0)), false, 'Sky permits zero normals');
});

test('explicit layouts, three passes, borrowed packets and FULL seed-only output', async () => {
  const f = fake(), bank = await prepareOpticalReactivePipelines({ device: f.device, h });
  assert.deepEqual(Object.keys(bank), ['seed', 'horizontal', 'vertical']);
  assert.deepEqual(bank.seed.layout.entries.map(e => e.binding), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(bank.seed.layout.entries[4].texture.sampleType, 'unfilterable-float');
  assert.equal(bank.vertical.layout.entries[3].buffer.type, 'read-only-storage');
  const o = args(f, bank), snapshot = o.plan.frameBytes.slice();
  assert.equal(encodeOpticalReactiveSupport(o), o.masks[2]);
  assert.deepEqual(f.passes.map(p => p.workgroups), [[3, 2], [1, 9], [17, 1]]);
  assert.ok(f.passes.every(p => p.ended)); assert.deepEqual(o.plan.frameBytes, snapshot);
  for (const p of f.passes) assert.equal(p.group.entries[0].resource.buffer, o.frameBuffer);
  assert.equal(f.passes[2].group.entries[3].resource.buffer, o.tileBuffer);
  const full = args(f, bank, 27); assert.equal(encodeOpticalReactiveSupport(full), full.masks[0]);
  assert.equal(f.passes.length, 4); assert.equal(f.passes[3].pipeline, bank.seed.pipeline);
  assert.ok(f.calls.every(([id]) => ['module', 'pipeline', 'group'].includes(id)), 'No resource allocations/uploads');
});

test('cancellation before admission, inside admission and during pipeline never returns a partial bank', async () => {
  for (const point of ['before', 'admission', 'pipeline']) {
    const f = fake(); let active = point !== 'before';
    const original = f.device.createComputePipelineAsync;
    if (point === 'pipeline') f.device.createComputePipelineAsync = async d => { const p = await original(d); active = false; return p; };
    const bank = await prepareOpticalReactivePipelines({ device: f.device, h, shouldContinue: () => active,
      admitCompile: async work => { if (point === 'admission') active = false; await work(); } });
    assert.equal(bank, null);
    if (point !== 'pipeline') assert.equal(f.calls.length, 0);
  }
});

test('cancellation after final admission cannot publish a bank', async () => {
  const f = fake(); let active = true, admissions = 0;
  const bank = await prepareOpticalReactivePipelines({ device: f.device, h, shouldContinue: () => active,
    admitCompile: async work => { await work(); if (++admissions === 3) active = false; } });
  assert.equal(bank === null, true, 'Cancellation after final admission must not publish');
});

test('compile diagnostics and pipeline failures reject rather than returning partial readiness', async () => {
  const f = fake(); f.device.createShaderModule = () => ({ getCompilationInfo: async () => ({ messages: [{ type: 'error', message: 'bad shader' }] }) });
  await assert.rejects(prepareOpticalReactivePipelines({ device: f.device, h }), /bad shader/);
  const g = fake(); g.device.createComputePipelineAsync = async () => { throw Error('bad pipeline'); };
  await assert.rejects(prepareOpticalReactivePipelines({ device: g.device, h }), /bad pipeline/);
});

test('borrowed formats, dimensions, aliases and packet bounds reject before any compute pass', async () => {
  const f = fake(), bank = await prepareOpticalReactivePipelines({ device: f.device, h });
  const changes = [o => { o.inputs.normal.format = 'rgba32float'; }, o => { o.inputs.guide.width++; },
    o => { o.inputs.normal = o.inputs.motion; }, o => { o.inputs.previousGuide = o.inputs.guide; },
    o => { o.inputs.previousNormal = o.inputs.normal; }, o => { o.inputs.previousNormal.width--; },
    o => { o.inputs.previousGuide.format = 'rgba16float'; }, o => { delete o.inputs.previousNormal; },
    o => { o.masks[2] = o.masks[0]; }, o => { delete o.masks[1]; },
    o => { o.masks[0].usage = 1; }, o => { o.inputs.material.sampleCount = 4; },
    o => { o.inputs.motion.dimension = '3d'; }, o => { o.inputs.guide.depthOrArrayLayers = 2; },
    o => { o.frameBuffer.size = 31; }, o => { o.frameBuffer.usage = 2; }, o => { o.tileBuffer.size = 20; },
    o => { o.tileBuffer.usage = 1; }, o => { new Uint32Array(o.plan.frameBytes.buffer)[4] = 385; },
    o => { new Uint32Array(o.plan.frameBytes.buffer)[7] = 5; }, o => { new Uint32Array(o.plan.frameBytes.buffer)[6] = 32; },
    o => { o.plan.frameBytes = new Uint8Array(31); }, o => { new Uint32Array(o.plan.frameBytes.buffer)[0] = 1; }];
  for (const change of changes) {
    const o = args(f, bank); change(o); const calls = f.calls.length;
    assert.throws(() => encodeOpticalReactiveSupport(o)); assert.equal(f.passes.length, 0); assert.equal(f.calls.length, calls);
  }
});

test('frame and tile buffer alias cannot masquerade as two immutable packets', async () => {
  const f = fake(), bank = await prepareOpticalReactivePipelines({ device: f.device, h }), o = args(f, bank);
  o.frameBuffer.usage = 3; o.tileBuffer = o.frameBuffer;
  assert.throws(() => encodeOpticalReactiveSupport(o)); assert.equal(f.passes.length, 0);
});

test('dispatch exceptions close the pass and propagate to the caller lifecycle', async () => {
  const f = fake(), bank = await prepareOpticalReactivePipelines({ device: f.device, h });
  const begin = f.encoder.beginComputePass.bind(f.encoder);
  f.encoder.beginComputePass = () => { const p = begin(); p.dispatchWorkgroups = () => { throw Error('dispatch failed'); }; return p; };
  assert.throws(() => encodeOpticalReactiveSupport(args(f, bank)), /dispatch failed/);
  assert.equal(f.passes.length, 1); assert.equal(f.passes[0].ended, true);
});
