import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createSpecularBrowserReplay, compareSpecularOutput } from '../rhi/specular-browser-replay.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { SPECULAR_QUERY_CHANNELS, SPECULAR_RETRY_CHANNELS } from '../rhi/specular-query-counters.mjs';
import { SOLAR_QUERY_CHANNELS } from '../rhi/specular-solar-counters.mjs';
import { CHARACTER_QUERY_CHANNELS } from '../rhi/specular-character-counters.mjs';

const constants = {
  GPUBufferUsage: { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128, INDIRECT:256, QUERY_RESOLVE: 512 },
  GPUTextureUsage: { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8 },
  GPUMapMode: { READ: 1 },
};
const previous = new Map(Object.keys(constants).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(constants)) Object.defineProperty(globalThis, key, { value, configurable: true });
after(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../rhi/glass-transport-plan.js', import.meta.url), 'utf8'), context);
const planner = context.window.EngineGlassTransportPlan;
const buffer = (id, bytes) => ({ id, descriptor: { kind: 'buffer', offset: 0, size: bytes.length }, parts: [{ bytes }] });
const texture = (id, width, height) => ({ id,
  descriptor: { kind: 'texture', width, height, layers: 1, mipLevelCount: 1, format: 'rgba16float' },
  parts: [{ mip: 0, layer: 0, width, height, bytes: new Uint8Array(width * height * 8).fill(3) }],
});
function fixture() {
  const plan = structuredClone(planner.createPlan({ viewWidth: 3, viewHeight: 2, recordStride: 32, tileWidth: 2, tileHeight: 2 }));
  const inputs = [buffer('group0:0', new Uint8Array(16).fill(7)), texture('group1:4', 3, 2),
    buffer('group2:0', new Uint8Array(plan.scratchBytes).fill(9)),
    buffer('group2:1', new Uint8Array(planner.packParameters(plan)))];
  const output = [texture('group1:9', 3, 2)];
  const entry = (binding, kind, descriptor) => ({ binding, visibility: 4, [kind]: descriptor });
  const stages = ['Expand', 'Solar', 'Compose'].map((id, index) => ({
    id, code: '@compute @workgroup_size(1) fn main() {}', entryPoint: 'main', readonly: index > 0, workgroupsZ: index + 1,
    bindGroups: [
      { entries: [entry(0, 'buffer', { type: 'uniform' }), entry(2, 'sampler', {})] },
      { entries: [entry(4, 'texture', {}), entry(9, 'storageTexture', { format: 'rgba16float' })] },
      { entries: [entry(0, 'buffer', { type: index > 0 ? 'read-only-storage' : 'storage' }),
        entry(1, 'buffer', { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 })] },
    ],
  }));
  const capture = { schemaVersion: 1, kind: 'single-frame-specular-capture', targetGeneration: 1, validationErrors: [],
    frame: { serial: 1, viewSlot: 0, viewWidth: 3, viewHeight: 2, viewOffsetX: 0, targetWidth: 3, targetHeight: 2 },
    inputs, output, sampler: { id: 'group0:2', descriptor: {} },
    views: [...inputs, ...output].filter(r => r.descriptor.kind === 'texture').map(r => ({ id: r.id, descriptor: {} })),
    transport: { plan, schedule: stages.map(s => ({ id: s.id, readonly: s.readonly, depth: s.workgroupsZ })), passGrouping: 'grouped' },
    manifest: { schemaVersion: 1, recordStride: 32, stages } };
  validateSpecularCapture(capture);
  return capture;
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Only byte transfer and lifecycle are emulated. Dispatch records commands,
// deliberately leaving poisoned output untouched; this is not a shader oracle.
function mockDevice({ failCompile = null, mapGate = null, counterWriter = null, frameWriter = null, timestampPairs = null } = {}) {
  const allocations = [], layouts = [], bindGroups = [], pipelines = [], writes = [], dispatches = [], events = [];
  const computePasses = [];
  let submissions = 0;
  function allocation(descriptor, extra = {}) {
    const object = { ...descriptor, ...extra, destroyed: false, destroy() {
      assert.equal(this.destroyed, false, 'resource destroyed once');
      this.destroyed = true; events.push(`destroy:${this.label}`);
    } };
    allocations.push(object);
    return object;
  }
  const device = {
    limits: { maxBufferSize: 1024 * 1024, maxStorageBufferBindingSize: 1024 * 1024,
      maxBindGroups: 4, maxStorageBuffersPerShaderStage: 8 },
    pushErrorScope(type) { events.push(`push:${type}`); },
    async popErrorScope() { events.push('pop'); return null; },
    createBuffer(d) {
      return allocation(d, { data: new Uint8Array(d.size), async mapAsync(mode) {
        assert.equal(mode, GPUMapMode.READ);
        events.push('map-start');
        if (mapGate) await mapGate.promise;
        assert.equal(this.destroyed, false, 'map must drain before destruction');
        events.push('map-ready');
      }, getMappedRange() { assert.equal(this.destroyed, false); return this.data.buffer; },
      unmap() { events.push('unmap'); } });
    },
    createTexture(d) {
      return allocation(d, { width: d.size[0], height: d.size[1], depthOrArrayLayers: d.size[2],
        data: new Uint8Array(d.size[0] * d.size[1] * d.size[2] * 8),
        createView() { return { texture: this }; } });
    },
    createSampler(d) { return { sampler: d }; },
    createBindGroupLayout(d) { layouts.push(d); return { descriptor: d }; },
    createBindGroup(d) { bindGroups.push(d); return d; },
    createPipelineLayout(d) { return d; },
    createShaderModule(d) { return d; },
    createQuerySet(d) { return allocation({ ...d, size:d.count * 8 }, { data:new Uint8Array(d.count * 8) }); },
    async createComputePipelineAsync(d) {
      pipelines.push(d);
      if (d.label === failCompile) throw Error('injected compile failure');
      return d;
    },
    createCommandEncoder() {
      const copies = [], timestampPasses = [];
      return {
        beginComputePass(descriptor = {}) {
          computePasses.push(descriptor);
          if (descriptor.timestampWrites) timestampPasses.push(descriptor.timestampWrites);
          let pipeline, offset, counterGroup;
          return { setPipeline(p) { pipeline = p; }, setBindGroup(index, group, offsets) {
            if (index === 2) offset = offsets[0];
            if (index === 3) counterGroup = group;
          }, dispatchWorkgroups(x, y, z) {
            dispatches.push({ stage: pipeline.label, offset, x, y, z });
            if (counterGroup && counterWriter) {
              const target = counterGroup.entries[0].resource.buffer;
              copies.push(() => counterWriter(target));
            }
          }, dispatchWorkgroupsIndirect(buffer, indirectOffset) {
            dispatches.push({stage:pipeline.label,offset,indirect:buffer,indirectOffset});
          }, end() { if (frameWriter) copies.push(() => frameWriter(allocations)); } };
        },
        clearBuffer(target) {
          copies.push(() => { target.data.fill(0); events.push(`clear:${target.label}`); });
        },
        copyTextureToBuffer(source, destination, size) {
          assert.equal(destination.bytesPerRow % 256, 0);
          copies.push(() => {
            const rowBytes = size[0] * 8;
            destination.buffer.data.fill(0xa5);
            for (let row = 0; row < size[1]; row++) destination.buffer.data.set(
              source.texture.data.subarray(row * rowBytes, (row + 1) * rowBytes),
              destination.offset + row * destination.bytesPerRow);
          });
        },
        resolveQuerySet(query, first, count, destination, offset) {
          assert.equal(first,0); assert.equal(count,query.count);
          assert.equal(query.type, 'timestamp');
          assert.equal(timestampPasses.length, count / 2);
          for (const [frame, writes] of timestampPasses.entries()) {
            assert.equal(writes.querySet, query, 'each pass writes the resolved query set');
            assert.equal(writes.beginningOfPassWriteIndex, frame * 2);
            assert.equal(writes.endOfPassWriteIndex, frame * 2 + 1);
            assert.ok(writes.endOfPassWriteIndex < query.count);
          }
          copies.push(()=>{ const view=new DataView(destination.data.buffer);
            assert.equal(query.destroyed, false, 'query remains alive through submission');
            for (let frame=0; frame<count/2; frame++) {
              const pair = timestampPairs?.[frame] ?? [BigInt(frame*4+1)*1000000n, BigInt(frame*4+3)*1000000n];
              view.setBigUint64(offset+frame*16,pair[0],true);
              view.setBigUint64(offset+frame*16+8,pair[1],true);
            } });
        },
        copyBufferToBuffer(source, sourceOffset, destination, offset, size) {
          copies.push(()=>destination.data.set(source.data.subarray(sourceOffset,sourceOffset+size),offset));
        },
        copyTextureToTexture(source, destination, size) {
          copies.push(()=>{ for(let row=0;row<size[1];row++) destination.texture.data.set(
            source.texture.data.subarray(row*source.texture.width*8,row*source.texture.width*8+size[0]*8),
            row*destination.texture.width*8); });
        },
        finish() { return copies; },
      };
    },
    queue: {
      writeBuffer(target, offset, bytes) {
        target.data.set(bytes, offset); writes.push({ kind: 'buffer', target, bytes: bytes.slice() });
      },
      writeTexture(destination, bytes, layout, size) {
        const target = destination.texture, rowBytes = size[0] * 8;
        for (let row = 0; row < size[1]; row++) target.data.set(
          bytes.subarray(row * layout.bytesPerRow, row * layout.bytesPerRow + rowBytes), row * target.width * 8);
        writes.push({ kind: 'texture', target, bytes: bytes.slice() });
      },
      submit(commands) { submissions++; for (const command of commands) for (const copy of command) copy(); },
      async onSubmittedWorkDone() {},
    },
  };
  return { device, allocations, layouts, bindGroups, pipelines, writes, dispatches, events, computePasses, get submissions() { return submissions; } };
}

test('factory reproduces captured descriptors and parameter range without automatic dispatch', async () => {
  const capture = fixture(), mock = mockDevice(), compiled = [];
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture, onCompile: event => compiled.push(event) });
  try {
    assert.equal(mock.submissions, 0);
    assert.equal(mock.dispatches.length, 0);
    assert.equal(mock.writes.length, 0);
    assert.deepEqual(mock.layouts, [capture.manifest.stages[0].bindGroups[0], capture.manifest.stages[0].bindGroups[1],
      ...capture.manifest.stages.map(s => s.bindGroups[2])]);
    for (const resource of [...capture.inputs, ...capture.output]) {
      const actual = mock.allocations.find(r => r.label === resource.id), d = resource.descriptor;
      if (d.kind === 'buffer') assert.equal(actual.size, d.size);
      else {
        assert.deepEqual(actual.size, [d.width, d.height, d.layers]);
        assert.equal(actual.format, d.format);
        assert.equal(actual.mipLevelCount, d.mipLevelCount);
      }
      assert.ok(actual.usage & (d.kind === 'buffer' ? GPUBufferUsage.COPY_DST : GPUTextureUsage.COPY_DST));
    }
    assert.ok(mock.allocations.find(r => r.label === 'group2:0').usage & GPUBufferUsage.STORAGE);
    assert.ok(mock.allocations.find(r => r.label === 'group0:0').usage & GPUBufferUsage.UNIFORM);
    assert.ok(mock.allocations.find(r => r.label === 'group1:4').usage & GPUTextureUsage.TEXTURE_BINDING);
    assert.ok(mock.allocations.find(r => r.label === 'group1:9').usage & GPUTextureUsage.STORAGE_BINDING);
    for (const group of mock.bindGroups.slice(2)) {
      assert.equal(group.entries[1].resource.size, 16);
      assert.equal(group.entries[1].resource.buffer.label, 'group2:1');
    }
    assert.deepEqual(compiled.map(e => [e.id, e.state]), capture.manifest.stages.flatMap(s => [[s.id, 'compiling'], [s.id, 'ready']]));
  } finally { await owner.close(); }
  assert.ok(mock.allocations.every(r => r.destroyed));
});

test('two runs restore every input, poison every output half word, and unpack padded rows', async () => {
  const capture = fixture(), before = structuredClone(capture), mock = mockDevice();
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture });
  try {
    for (let repeat = 0; repeat < 2; repeat++) {
      const start = mock.writes.length;
      const result = await owner.run();
      const writes = mock.writes.slice(start);
      assert.equal(writes.length, capture.inputs.length + 1);
      for (const input of capture.inputs) assert.deepEqual(writes.find(w => w.target.label === input.id).bytes, input.parts[0].bytes);
      const poison = writes.at(-1).bytes, view = new DataView(poison.buffer);
      assert.equal(poison.length, 48);
      for (let byte = 0; byte < poison.length; byte += 2) assert.equal(view.getUint16(byte, true), 0x7e01);
      assert.deepEqual(result.outputBytes, poison);
      assert.equal(result.exact, false);
      assert.equal(result.nonfiniteHalfWords, 24);
      for (const resource of mock.allocations.filter(r => !r.destroyed)) resource.data.fill(0xff);
    }
    const expectedDispatches = capture.transport.plan.tiles.flatMap(tile => capture.manifest.stages.map(s => ({
      stage: s.id, offset: tile.dynamicOffset, x: tile.workgroupsX, y: tile.workgroupsY, z: s.workgroupsZ,
    })));
    assert.deepEqual(mock.dispatches, [...expectedDispatches, ...expectedDispatches]);
    assert.equal(mock.submissions, 2);
    assert.deepEqual(capture, before);
  } finally { await owner.close(); }
});

test('unknown omission rejects without work; explicit omission skips only that stage', async () => {
  const mock = mockDevice(), owner = await createSpecularBrowserReplay({ device: mock.device, capture: fixture() });
  try {
    await assert.rejects(owner.run({ omitStage: 'unknown' }), /Unknown omitted stage/);
    await assert.rejects(owner.run({ mutateLitColor: 1 }), /boolean/);
    assert.equal(mock.writes.length, 0);
    await owner.run({ omitStage: 'Solar' });
    assert.deepEqual(mock.dispatches.map(d => d.stage), ['Expand', 'Compose', 'Expand', 'Compose']);
  } finally { await owner.close(); }
});

test('compile failure destroys all allocated owned resources', async () => {
  const mock = mockDevice({ failCompile: 'Solar' });
  await assert.rejects(createSpecularBrowserReplay({ device: mock.device, capture: fixture() }), /injected compile failure/);
  assert.ok(mock.allocations.length > 0);
  assert.ok(mock.allocations.every(r => r.destroyed));
  assert.equal(mock.submissions, 0);
  assert.equal(mock.events.filter(e => e === 'pop').length, 1);
});

test('busy rejects; close drains pending map before destroying and rejects closed result', async () => {
  const gate = deferred(), mock = mockDevice({ mapGate: gate });
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture: fixture() });
  const run = owner.run(), rejected = assert.rejects(run, /closed during readback/);
  assert.ok(mock.events.includes('map-start'));
  await assert.rejects(owner.run(), /closed or busy/);
  const closing = owner.close();
  await Promise.resolve();
  assert.ok(mock.allocations.every(r => !r.destroyed));
  await assert.rejects(owner.run(), /closed or busy/);
  gate.resolve();
  await rejected;
  await closing;
  assert.ok(mock.allocations.every(r => r.destroyed));
  const drained = mock.events.indexOf('unmap');
  assert.ok(drained > mock.events.indexOf('map-ready'));
  assert.ok(mock.events.findIndex(e => e.startsWith('destroy:')) > drained);
  await owner.close();
});

function halves(words, offset = 0) {
  const bytes = new Uint8Array(words.length * 2 + offset + 4).subarray(offset, offset + words.length * 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  words.forEach((word, index) => view.setUint16(index * 2, word, true));
  return bytes;
}

test('variants reuse the exact resource/layout owners and replace only selected pipelines', async () => {
  const mock = mockDevice(), owner = await createSpecularBrowserReplay({ device: mock.device, capture: fixture() });
  try {
    const allocated = mock.allocations.length, bound = mock.bindGroups.length;
    await owner.compileVariant('narrow', { Expand: 'new entry source' });
    assert.equal(mock.allocations.length, allocated);
    assert.equal(mock.bindGroups.length, bound);
    assert.equal(mock.pipelines.at(-1).layout, mock.pipelines[0].layout);
    await owner.run({ variant: 'narrow' });
    assert.deepEqual(mock.dispatches.map(d => d.stage), ['narrow-Expand','Solar','Compose','narrow-Expand','Solar','Compose']);
    await assert.rejects(owner.compileVariant('narrow', { Expand:'again' }), /Unique variant/);
    await assert.rejects(owner.compileVariant(null, { Expand:'again' }), /Unique variant/);
    await assert.rejects(owner.run({ variant:'missing' }), /Unknown replay variant/);
  } finally { await owner.close(); }
});

test('failed variant compilation leaves the reference usable and does not publish a partial bank', async () => {
  const mock = mockDevice({ failCompile: 'broken-Expand' });
  const owner = await createSpecularBrowserReplay({ device:mock.device, capture:fixture() });
  try {
    await assert.rejects(owner.compileVariant('broken', { Expand:'bad source' }), /injected compile/);
    await assert.rejects(owner.run({ variant:'broken' }), /Unknown replay variant/);
    await owner.run();
    assert.equal(mock.submissions, 1);
    assert.equal(mock.allocations.filter(r => r.label==='group2:0').length, 1);
  } finally { await owner.close(); }
});

test('variant compilation drains before close retires shared owners', async () => {
  const gate = deferred(), mock = mockDevice();
  const owner = await createSpecularBrowserReplay({ device:mock.device, capture:fixture() });
  const create = mock.device.createComputePipelineAsync;
  mock.device.createComputePipelineAsync = async d => { if(d.label==='slow-Expand') await gate.promise; return create(d); };
  const pending = owner.compileVariant('slow',{ Expand:'slow source' });
  const rejected = assert.rejects(pending,/closed during variant/);
  await Promise.resolve();
  const closing = owner.close();
  assert.ok(mock.allocations.every(r=>!r.destroyed));
  gate.resolve(); await rejected; await closing;
  assert.ok(mock.allocations.every(r=>r.destroyed));
});

test('timing requires explicit supported capability before allocating resources', async () => {
  const mock = mockDevice();
  await assert.rejects(createSpecularBrowserReplay({ device:mock.device,capture:fixture(),timestamps:true }),/timestamp capability/);
  assert.equal(mock.allocations.length,0);
});

test('explicit timing resolves submitted timestamps alongside the full poisoned output', async () => {
  const mock = mockDevice(); mock.device.features = new Set(['timestamp-query']);
  const owner = await createSpecularBrowserReplay({ device:mock.device,capture:fixture(),timestamps:true });
  try {
    const result = await owner.run();
    assert.equal(result.gpuMilliseconds, 2);
    assert.equal(result.nonfiniteHalfWords, 24, 'mock does not emulate shader math');
    assert.equal(result.outputBytes.length,48);
    assert.ok(mock.allocations.some(r=>(r.usage & GPUBufferUsage.QUERY_RESOLVE)!==0));
  } finally { await owner.close(); }
  assert.ok(mock.allocations.every(r=>r.destroyed));
});

test('GPU resident canonical restore uploads once, restores all inputs and recovers after mutation', async () => {
  const capture=fixture(), mock=mockDevice();
  const owner=await createSpecularBrowserReplay({device:mock.device,capture,gpuResidentRestore:true});
  try {
    const writes=mock.writes.length;
    assert.equal(mock.submissions,1,'explicit resident creation snapshots uploaded inputs');
    for(const input of capture.inputs) mock.allocations.find(r=>r.label===input.id).data.fill(0xff);
    await owner.run();
    for(const input of capture.inputs) assert.deepEqual(mock.allocations.find(r=>r.label===input.id).data,input.parts[0].bytes);
    await owner.run({mutateLitColor:true});
    assert.deepEqual(mock.allocations.find(r=>r.label==='group1:4').data.slice(0,8),new Uint8Array(8));
    await owner.run();
    assert.deepEqual(mock.allocations.find(r=>r.label==='group1:4').data,capture.inputs.find(r=>r.id==='group1:4').parts[0].bytes);
    assert.equal(mock.writes.length,writes,'no CPU uploads in any resident replay');
  } finally { await owner.close(); }
  assert.ok(mock.allocations.every(r=>r.destroyed));
});

test('candidate workgroup declaration must match dispatch metadata and preserves partial tile coverage', async () => {
  const mock=mockDevice();Object.assign(mock.device.limits,{maxComputeWorkgroupSizeX:256,maxComputeWorkgroupSizeY:256,maxComputeInvocationsPerWorkgroup:256});
  const capture=fixture(), owner=await createSpecularBrowserReplay({device:mock.device,capture});
  try {
    const code='@compute @workgroup_size(8, 4)\nfn main() {}';
    await assert.rejects(owner.compileVariant('omitted',{Expand:code}),/dispatch metadata/);
    await assert.rejects(owner.compileVariant('wrong',{Expand:code},{Expand:[8,8]}),/mismatch/);
    await assert.rejects(owner.compileVariant('large',{Expand:code},{Expand:[1024,4]}),/device limit/);
    await owner.compileVariant('small',{Expand:code},{Expand:[8,4]});
    await owner.run({variant:'small'});
    assert.deepEqual(mock.dispatches.filter(d=>d.stage==='small-Expand').map(d=>[d.x,d.y]),
      capture.transport.plan.tiles.map(t=>[Math.ceil(t.width/8),Math.ceil(t.height/4)]));
    assert.deepEqual(mock.dispatches.filter(d=>d.stage==='Solar').map(d=>[d.x,d.y]),
      capture.transport.plan.tiles.map(t=>[t.workgroupsX,t.workgroupsY]));
  } finally { await owner.close(); }
});

test('resident initialization failure registers the poison allocation before creating the next texture', async () => {
  const mock=mockDevice(), create=mock.device.createTexture;
  mock.device.createTexture=d=>{ if(d.label==='canonical-input-mutation') throw Error('injected second texture failure'); return create(d); };
  await assert.rejects(createSpecularBrowserReplay({device:mock.device,capture:fixture(),gpuResidentRestore:true}),/second texture/);
  assert.ok(mock.allocations.some(r=>r.label==='canonical-output-poison'));
  assert.ok(mock.allocations.every(r=>r.destroyed));
});

test('resident copies encode every mip and layer in both directions', async () => {
  const capture=fixture(), parts=[];
  for(let mip=0;mip<2;mip++) for(let layer=0;layer<2;layer++) {
    const width=2>>mip,height=2>>mip;parts.push({mip,layer,width,height,bytes:new Uint8Array(width*height*8).fill(5+mip+layer)});
  }
  capture.inputs.push({id:'group0:3',descriptor:{kind:'texture',width:2,height:2,layers:2,mipLevelCount:2,format:'rgba16float'},parts});
  capture.views.push({id:'group0:3',descriptor:{}});
  for(const stage of capture.manifest.stages) stage.bindGroups[0].entries.push({binding:3,visibility:4,texture:{viewDimension:'2d-array'}});
  const mock=mockDevice(), create=mock.device.createCommandEncoder, copies=[];
  mock.device.createCommandEncoder=(...args)=>{
    const encoder=create(...args), copy=encoder.copyTextureToTexture;
    encoder.copyTextureToTexture=(a,b,size)=>{
      if([a.texture.label,b.texture.label].includes('group0:3')) copies.push({from:a.texture.label,to:b.texture.label,mip:a.mipLevel,origin:a.origin,destMip:b.mipLevel,destOrigin:b.origin,size});
      else copy(a,b,size);
    };return encoder;
  };
  const owner=await createSpecularBrowserReplay({device:mock.device,capture,gpuResidentRestore:true});
  try { await owner.run(); } finally { await owner.close(); }
  assert.equal(copies.length,8);
  for(const [i,part] of parts.entries()) for(const [start,from,to] of [[0,'group0:3','canonical-group0:3'],[4,'canonical-group0:3','group0:3']]) {
    assert.deepEqual(copies[start+i],{from,to,mip:part.mip,origin:[0,0,part.layer],destMip:part.mip,destOrigin:[0,0,part.layer],size:[part.width,part.height,1]});
  }
});
test('comparison checks alpha and every pixel, including nonzero byte offsets', () => {
  const expected = halves(Array(16).fill(0x3c00), 6);
  const actual = expected.slice();
  new DataView(actual.buffer).setUint16(30, 0x4000, true);
  const result = compareSpecularOutput(actual, expected, 2);
  assert.equal(result.exact, false);
  assert.equal(result.mismatchedHalfWords, 1);
  assert.equal(result.maxAbsoluteError, 1);
  assert.deepEqual(result.firstMismatch, { x: 1, y: 1, channel: 3, actual: 0x4000, expected: 0x3c00 });
  assert.equal(compareSpecularOutput(expected, halves(Array(16).fill(0x3c00), 2), 2).exact, true);
});
test('comparison counts NaN/infinity even for bit-identical words and distinguishes signs', () => {
  const nonfinite = halves([0x7e01, 0x7c00, 0xfc00, 0]);
  const result = compareSpecularOutput(nonfinite, nonfinite.slice(), 1);
  assert.equal(result.exact, false);
  assert.equal(result.mismatchedHalfWords, 0);
  assert.equal(result.nonfiniteHalfWords, 3);
  assert.equal(result.firstMismatch, null);
  const signs = compareSpecularOutput(halves([0x8000, 0xbc00, 1, 0]), halves([0, 0x3c00, 0, 0]), 1);
  assert.equal(signs.mismatchedHalfWords, 3);
  assert.equal(signs.maxAbsoluteError, 2);
  assert.equal(signs.firstMismatch.channel, 0);
  assert.equal(compareSpecularOutput(halves([1, 0, 0, 0]), halves([0, 0, 0, 0]), 1).maxAbsoluteError, 2 ** -24);
});
function queryPlan() {
  return { stageId: 'Expand', wordsPerPixel: 8, channels: [...SPECULAR_QUERY_CHANNELS] };
}

test('query variants clear and read every counter record without claiming mocked shader correctness', async () => {
  const capture = fixture();
  // Test pattern only; no WGSL execution is emulated. Other words require clear.
  const mock = mockDevice({ counterWriter(target) {
    const view = new DataView(target.data.buffer);
    for (let pixel = 0; pixel < 6; pixel++) {
      view.setUint32(pixel * 32, 0x41515259, true);
      view.setUint32(pixel * 32 + 4, pixel + 2, true);
    }
  } });
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture });
  try {
    const plan = queryPlan();
    await owner.compileVariant('query-counts', { Expand: capture.manifest.stages[0].code }, {}, plan);
    plan.channels[0] = 'mutated';
    const counter = mock.allocations.find(value => value.label === 'query-counts-query-counters');
    assert.equal(counter.size, 6 * 32);
    assert.equal(mock.pipelines.at(-1).layout.bindGroupLayouts.length, 4);
    for (let repeat = 0; repeat < 2; repeat++) {
      counter.data.fill(0xff);
      const result = await owner.run({ variant: 'query-counts' });
      assert.equal(result.exact, false, 'mock leaves original output poisoned, not a shader oracle');
      assert.equal(result.instrumentationOnly, true);
      assert.equal(result.performanceComparable, false);
      assert.equal(result.queryCounters.pixelCount, 6);
      assert.equal(result.queryCounters.channels[0].total, 27);
      assert.equal(result.queryCounters.channels[0].max, 7);
      assert.equal(result.queryCounters.channels[1].total, 0);
    }
    assert.equal(mock.events.filter(value => value === 'clear:query-counts-query-counters').length, 2);
    await assert.rejects(owner.run({ variant: 'query-counts', omitStage: 'Expand' }),
      error => error.code === 'AIR_QUERY_COUNTER_COVERAGE');
    assert.equal((await owner.run({ variant: 'query-counts' })).queryCounters.channels[0].total, 27);
  } finally { await owner.close(); }
  assert.ok(mock.allocations.every(value => value.destroyed));
});

test('query resource admission is bounded and failed compilation does not publish or leak its buffer', async () => {
  const capture = fixture(), mock = mockDevice({ failCompile: 'query-fail-Expand' });
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture });
  try {
    const initial = mock.allocations.length;
    for (const invalid of [{ ...queryPlan(), wordsPerPixel: 16 }, { ...queryPlan(), channels: Array(7).fill('bad') },
      { ...queryPlan(), stageId: 'unknown' }]) {
      await assert.rejects(owner.compileVariant('invalid', { Expand: capture.manifest.stages[0].code }, {}, invalid), /Query counters/);
    }
    assert.equal(mock.allocations.length, initial);
    mock.device.limits.maxBindGroups = 3;
    await assert.rejects(owner.compileVariant('limits', { Expand: capture.manifest.stages[0].code }, {}, queryPlan()), /Query counters/);
    mock.device.limits.maxBindGroups = 4;
    await assert.rejects(owner.compileVariant('query-fail', { Expand: capture.manifest.stages[0].code }, {}, queryPlan()), /injected compile failure/);
    assert.ok(mock.allocations.find(value => value.label === 'query-fail-query-counters').destroyed);
    await assert.rejects(owner.run({ variant: 'query-fail' }), /Unknown replay variant/);
    await owner.run();
  } finally { await owner.close(); }
  assert.ok(mock.allocations.every(value => value.destroyed));
});

test('retry profile keeps the same buffer ABI and rejects mixed channel schemas', async () => {
  const capture = fixture(), mock = mockDevice();
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture });
  try {
    const plan = { ...queryPlan(), channels: [...SPECULAR_RETRY_CHANNELS] };
    await owner.compileVariant('retry-counts', { Expand: capture.manifest.stages[0].code }, {}, plan);
    assert.equal(mock.allocations.find(value => value.label === 'retry-counts-query-counters').size, 6 * 32);
    const initial = mock.allocations.length;
    plan.channels[0] = 'overrelaxRejectedIterations';
    plan.channels[6] = 'bodyQueryCalls';
    await assert.rejects(owner.compileVariant('mixed-counts', { Expand: capture.manifest.stages[0].code }, {}, plan), /Query counters/);
    assert.equal(mock.allocations.length, initial);
  } finally { await owner.close(); }
});

test('Solar profile binds instrumentation to selected stage and rejects mixed channels', async () => {
  const capture=fixture(), mock=mockDevice();
  const owner=await createSpecularBrowserReplay({device:mock.device,capture});
  try {
    const plan={stageId:'Solar',wordsPerPixel:8,channels:[...SOLAR_QUERY_CHANNELS]};
    await owner.compileVariant('solar-counts',{Solar:capture.manifest.stages[1].code},{},plan);
    assert.equal(mock.pipelines.find(p=>p.label==='solar-counts-Solar').layout.bindGroupLayouts.length,4);
    const initial=mock.allocations.length;
    plan.channels[1]='globalDistanceCalls';
    await assert.rejects(owner.compileVariant('solar-mixed',{Solar:capture.manifest.stages[1].code},{},plan),/Query counters/);
    assert.equal(mock.allocations.length,initial);
  } finally { await owner.close(); }
  assert.ok(mock.allocations.every(r=>r.destroyed));
});

test('character counter channels bind only selected stage and reject mixed schema before allocation',async()=>{
  const capture=fixture(),mock=mockDevice(),owner=await createSpecularBrowserReplay({device:mock.device,capture});
  try {
    const plan={stageId:'Solar',wordsPerPixel:8,channels:[...CHARACTER_QUERY_CHANNELS]};
    await owner.compileVariant('character-counts',{Solar:capture.manifest.stages[1].code},{},plan);
    assert.equal(mock.pipelines.find(p=>p.label==='character-counts-Solar').layout.bindGroupLayouts.length,4);
    assert.equal(mock.pipelines.filter(p=>p.label.startsWith('character-counts-')).length,1);
    const count=mock.allocations.length;plan.channels[0]='bodyQueryCalls';
    await assert.rejects(owner.compileVariant('mixed-character',{Solar:capture.manifest.stages[1].code},{},plan),/Query counters/);
    assert.equal(mock.allocations.length,count);
  } finally {await owner.close();}
  assert.ok(mock.allocations.every(r=>r.destroyed));
});

test('sustained reference submits once, preserves and compares every poisoned frame, no CPU uploads', async () => {
  const capture = fixture(), mock = mockDevice();
  mock.device.features = new Set(['timestamp-query']);
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture, timestamps: true, gpuResidentRestore: true });
  try {
    const before = mock.submissions, writes = mock.writes.length, dispatches = mock.dispatches.length;
    const result = await owner.runBatch({ iterations: 8 });
    assert.equal(mock.submissions, before + 1);
    assert.equal(mock.writes.length, writes);
    assert.equal(mock.dispatches.length - dispatches, 8 * capture.transport.plan.tiles.length * 3);
    const batchQuery = mock.allocations.find(r => r.type === 'timestamp' && r.count === 16);
    assert.equal(mock.computePasses.length, 8);
    for (const [frame, pass] of mock.computePasses.entries()) {
      assert.equal(pass.timestampWrites.querySet, batchQuery);
      assert.equal(pass.timestampWrites.beginningOfPassWriteIndex, frame * 2);
      assert.equal(pass.timestampWrites.endOfPassWriteIndex, frame * 2 + 1);
    }
    assert.equal(batchQuery.destroyed, true);
    assert.equal(result.mode, 'single-submit-reference');
    assert.equal(result.performanceComparable, false);
    assert.equal(result.exact, false, 'mock is not a shader oracle; each frame must remain poisoned');
    assert.equal(result.samples.length, 8);
    for (const sample of result.samples) {
      assert.equal(sample.gpuMilliseconds, 2);
      assert.equal(sample.nonfiniteHalfWords, 24);
      assert.equal(sample.exact, false);
      assert.equal('outputBytes' in sample, false);
    }
    assert.equal(mock.allocations.filter(r => r.label === 'diagnostic-resource-snapshot').length, 9);
    assert.ok(mock.allocations.filter(r => r.label === 'diagnostic-resource-snapshot' || r.label === 'sustained-timestamps').every(r => r.destroyed));
  } finally { await owner.close(); }
  assert.ok(mock.allocations.every(r => r.destroyed));
});

test('sustained admission is bounded before allocation and failure retires unpublished query resources', async () => {
  const capture = fixture(), mock = mockDevice();
  mock.device.features = new Set(['timestamp-query']);
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture, timestamps: true, gpuResidentRestore: true });
  try {
    const before = mock.allocations.length;
    for (const iterations of [0, 1, 9, 2.5, NaN]) await assert.rejects(owner.runBatch({ iterations }), /2\.\.8 iterations/);
    for (const options of [null, [], { variant: 'reference' }, { omitStage: 'Expand' }]) {
      await assert.rejects(owner.runBatch(options), /only reference iteration count/);
    }
    assert.equal(mock.allocations.length, before);
    mock.device.limits.maxBufferSize = 511;
    await assert.rejects(owner.runBatch(), /readback budget/);
    assert.equal(mock.allocations.length, before);
    mock.device.limits.maxBufferSize = 1024 * 1024;
    const create = mock.device.createBuffer;
    mock.device.createBuffer = descriptor => {
      if (descriptor.label === 'sustained-timestamps') throw Error('injected batch allocation');
      return create(descriptor);
    };
    await assert.rejects(owner.runBatch(), /injected batch allocation/);
    assert.equal(mock.allocations.at(-1).destroyed, true);
    mock.device.createBuffer = create;
    await owner.run();
  } finally { await owner.close(); }
  const noResident = mockDevice();
  noResident.device.features = new Set(['timestamp-query']);
  const other = await createSpecularBrowserReplay({ device: noResident.device, capture, timestamps: true });
  try { await assert.rejects(other.runBatch(), /timestamps and resident restore/); }
  finally { await other.close(); }
});

test('batch restores inputs and poisons output each frame, preserving distinct frame results', async () => {
  let frame = 0;
  const capture = fixture();
  const mock = mockDevice({ frameWriter(allocations) {
    for (const input of capture.inputs) {
      const resource = allocations.find(r => r.label === input.id);
      assert.deepEqual(resource.data, input.parts[0].bytes, `frame ${frame} restores ${input.id}`);
      resource.data.fill(0xcc);
    }
    const target = allocations.find(r => r.label === 'group1:9');
    const words = new DataView(target.data.buffer);
    for (let byte = 0; byte < target.data.length; byte += 2) {
      assert.equal(words.getUint16(byte, true), 0x7e01, `frame ${frame} output is poisoned`);
    }
    target.data.fill(3);
    new DataView(target.data.buffer).setUint16(0, ++frame, true);
  } });
  mock.device.features = new Set(['timestamp-query']);
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture, timestamps: true, gpuResidentRestore: true });
  try {
    const result = await owner.runBatch();
    assert.equal(frame, 8);
    assert.deepEqual(result.samples.map(sample => sample.firstMismatch.actual), [1,2,3,4,5,6,7,8]);
    assert.ok(result.samples.every(sample => sample.mismatchedHalfWords === 1));
  } finally { await owner.close(); }
});

test('batch rejects zero, reversed, and overlapping GPU timestamp intervals and retires resources', async () => {
  for (const timestampPairs of [
    [[1n, 1n], [4n, 6n]],
    [[3n, 2n], [4n, 6n]],
    [[1n, 3n], [2n, 4n]],
  ]) {
    const mock = mockDevice({ timestampPairs });
    mock.device.features = new Set(['timestamp-query']);
    const owner = await createSpecularBrowserReplay({ device: mock.device, capture: fixture(), timestamps: true, gpuResidentRestore: true });
    try {
      const before = mock.allocations.length, submissions = mock.submissions;
      await assert.rejects(owner.runBatch({ iterations: 2 }), /Invalid sustained GPU timestamp order/);
      assert.equal(mock.submissions, submissions + 1);
      assert.ok(mock.allocations.slice(before).every(resource => resource.destroyed));
      timestampPairs.length = 0;
      await owner.run();
    } finally { await owner.close(); }
    assert.ok(mock.allocations.every(resource => resource.destroyed));
  }
});

test('close drains all batch readbacks and busy rejects additional work', async () => {
  const gate = deferred(), mock = mockDevice({ mapGate: gate });
  mock.device.features = new Set(['timestamp-query']);
  const owner = await createSpecularBrowserReplay({ device: mock.device, capture: fixture(), timestamps: true, gpuResidentRestore: true });
  const batch = owner.runBatch({ iterations: 2 });
  const rejected = assert.rejects(batch, /closed during sustained readback/);
  await assert.rejects(owner.run(), /closed or busy/);
  const closing = owner.close();
  assert.ok(mock.allocations.some(r => !r.destroyed));
  gate.resolve(); await rejected; await closing;
  assert.ok(mock.allocations.every(r => r.destroyed));
});

function receiverFixture() {
  const capture=fixture(), [expand,solar,compose]=capture.manifest.stages;
  capture.inputs.push(texture('group1:0',3,2));
  capture.views.push({id:'group1:0',descriptor:{}});
  capture.manifest.stages=[{...structuredClone(expand),id:'Prepare'},expand,
    {...structuredClone(solar),id:'Lighting'},solar,compose];
  for (const stage of capture.manifest.stages) stage.bindGroups[1].entries.push({binding:0,visibility:4,texture:{}});
  capture.transport.schedule=capture.manifest.stages.map(s=>({id:s.id,readonly:s.readonly,depth:s.workgroupsZ}));
  return capture;
}
function receiverPlan(capture) {
  const capacity=capture.transport.plan.capacity;
  return {stageId:'Expand',capacity,queueBytes:capacity*8,metadataBytes:16,indirectBytes:12,
    code:'@compute @workgroup_size(64) fn main() {}',resetEntryPoint:'airReceiverReset',scanEntryPoint:'airReceiverScan',finalizeEntryPoint:'airReceiverFinalize'};
}
function receiverDevice(options) {
  const mock=mockDevice(options);
  Object.assign(mock.device.limits,{maxComputeWorkgroupSizeX:256,maxComputeWorkgroupSizeY:256,maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupStorageSize:16384});
  return mock;
}
test('receiver queue preserves tile-major Prepare/Compose and includes reset/scan/finalize before indirect Expand',async()=>{
  const capture=receiverFixture(),mock=receiverDevice();
  const owner=await createSpecularBrowserReplay({device:mock.device,capture});
  try {
    await owner.compileReceiverQueueVariant('receiver',receiverPlan(capture));
    assert.equal(mock.pipelines.find(p=>p.label==='receiver-expand').layout.bindGroupLayouts[3].descriptor.entries.length,2);
    assert.deepEqual(mock.pipelines.find(p=>p.label==='receiver-scan').layout.bindGroupLayouts[0].descriptor.entries.map(e=>[e.binding,e.buffer.type]),[[0,'uniform']]);
    const result=await owner.run({variant:'receiver'});
    assert.equal(result.exact,false,'mock does not execute WGSL');
    for(const [index,tile] of capture.transport.plan.tiles.entries()) {
      const calls=mock.dispatches.slice(index*8,index*8+8);
      assert.deepEqual(calls.map(c=>c.stage),['Prepare','receiver-reset','receiver-scan','receiver-finalize','receiver-expand','Lighting','Solar','Compose']);
      assert.ok(calls.every(c=>c.offset===tile.dynamicOffset));
      assert.equal(calls[4].indirectOffset,0);
      assert.equal(calls[4].indirect.label,'receiver-indirect');
    }
    await assert.rejects(owner.run({omitReceiverStage:'scan'}),/Unknown receiver queue control/);
    mock.dispatches.length=0;
    await owner.run({variant:'receiver',omitReceiverStage:'scan'});
    assert.equal(mock.dispatches.some(c=>c.stage==='receiver-scan'),false);
    assert.equal(mock.dispatches.filter(c=>c.stage==='receiver-reset').length,capture.transport.plan.tiles.length);
  }finally{await owner.close();}
  assert.ok(mock.allocations.every(r=>r.destroyed));
});
test('queue admission and failed pipeline leave no partial variant or buffer leak',async()=>{
  const capture=receiverFixture(),mock=receiverDevice({failCompile:'receiver-scan'});
  const owner=await createSpecularBrowserReplay({device:mock.device,capture});
  try {
    const plan=receiverPlan(capture),before=mock.allocations.length;
    await assert.rejects(owner.compileReceiverQueueVariant('bad',{...plan,capacity:0}),/admission/);
    assert.equal(mock.allocations.length,before);
    await assert.rejects(owner.compileReceiverQueueVariant('receiver',plan),/injected compile failure/);
    assert.ok(mock.allocations.slice(before).every(r=>r.destroyed));
    await assert.rejects(owner.run({variant:'receiver'}),/Unknown replay variant/);
    await owner.run();
  }finally{await owner.close();}
});

test('comparison rejects invalid types, partial RGBA pixels, extents and widths', () => {
  for (const args of [[[], new Uint8Array(8), 1], [new Uint8Array(8), new Uint8Array(16), 1],
    [new Uint8Array(6), new Uint8Array(6), 1], [new Uint8Array(8), new Uint8Array(8), 0],
    [new Uint8Array(8), new Uint8Array(8), 1.5]]) assert.throws(() => compareSpecularOutput(...args), /RGBA16F/);
});
