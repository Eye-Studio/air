import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebGPUPlanarOpticalLayers } from '../rhi/webgpu-planar-optical-layers.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';

globalThis.GPUShaderStage ??= { COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { STORAGE: 128 };
const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }

function fixture({ bufferFailure = 0, groupFailure = 0, compileFailure = 0, fence, fenceSequence } = {}) {
  const owned = [], borrowed = [], groups = [], trace = [], saved = [];
  let bufferCalls = 0, groupCalls = 0, moduleCalls = 0, fences = 0;
  const resource = (label, size) => ({ label, size, destroyed: 0, destroy() { this.destroyed++; } });
  const borrow = (label, size) => { const b = resource(label, size); borrowed.push(b); return b; };
  const texture = label => { const t = borrow(label); t.createView = () => ({ texture: t }); return t; };
  const sceneLayout = { entries: [] }, sceneGroup = { layout: sceneLayout, entries: [] };
  const device = {
    queue: { onSubmittedWorkDone() { const attempt = fences++; return (fenceSequence ? fenceSequence[attempt]?.promise : fence?.promise) ?? Promise.resolve(); },
      writeBuffer() { throw Error('Unexpected upload'); }, submit() { throw Error('Owner must not submit'); } },
    createBuffer(d) {
      if (++bufferCalls === bufferFailure) throw Error('Injected buffer allocation failure');
      assert.equal(d.usage, GPUBufferUsage.STORAGE);
      const b = resource('owned-' + bufferCalls, d.size); owned.push(b); return b;
    },
    createBindGroupLayout(d) {
      assert.equal(new Set(d.entries.map(e => e.binding)).size, d.entries.length); return d;
    },
    createPipelineLayout(d) { return d; },
    createShaderModule({ code }) {
      const number = ++moduleCalls;
      return { code, getCompilationInfo: async () => ({ messages: number === compileFailure ? [{ type: 'error', message: 'Injected compile failure' }] : [] }) };
    },
    async createComputePipelineAsync(d) {
      let layouts = d.layout.bindGroupLayouts;
      if (d.layout === 'auto') {
        assert.equal(d.compute.entryPoint, 'opticalLayersMain');
        layouts = [{ entries: Array.from({ length: 11 }, (_, binding) => ({ binding,
          ...(binding < 3 ? { buffer: { minBindingSize: binding === 2 ? 16 : 0 } } : { texture: {} }) })) }];
      }
      return { entryPoint: d.compute.entryPoint, layouts, getBindGroupLayout: i => layouts[i] };
    },
    createBindGroup(d) {
      if (++groupCalls === groupFailure) throw Error('Injected bind group failure');
      const expected = d.layout.entries.map(e => e.binding).sort((a, b) => a - b);
      assert.deepEqual(d.entries.map(e => e.binding).sort((a, b) => a - b), expected, 'Exact bindings, including noncontiguous 15');
      for (const e of d.entries) {
        const declaration = d.layout.entries.find(x => x.binding === e.binding);
        if (declaration.buffer) {
          assert.ok(e.resource?.buffer && !e.resource.buffer.destroyed);
          assert.ok(e.resource.buffer.size >= (declaration.buffer.minBindingSize ?? 0));
        } else assert.ok(e.resource?.texture && !e.resource.texture.destroyed);
      }
      groups.push(d); return d;
    },
  };
  const encoder = { beginComputePass() {
    trace.push(['begin']); let pipeline, ended = false; const bound = new Map();
    return {
      setPipeline(p) { assert.ok(!ended); pipeline = p; trace.push(['pipeline', p.entryPoint]); },
      setBindGroup(index, group) {
        assert.ok(!ended && pipeline); assert.equal(group.layout, pipeline.layouts[index]);
        bound.set(index, group); trace.push(['group', index, group]);
      },
      dispatchWorkgroups(x, y, z = 1) {
        assert.ok(!ended && pipeline);
        for (let i = 0; i < pipeline.layouts.length; i++) assert.ok(bound.has(i));
        trace.push(['dispatch', pipeline.entryPoint, x, y, z, new Map(bound)]);
      },
      end() { assert.ok(!ended); ended = true; trace.push(['end']); },
    };
  } };
  const tiles = [[0, 0, 128, 128], [128, 0, 13, 9]].map((tile, i) => ({ tile, tileBuffer: borrow('tile-' + i, 16) }));
  const args = { device, h, params, sceneLayout, records: new Map([
    ['specular', borrow('specular-records', 128 * 128 * 384)], ['glossy', borrow('glossy-records', 128 * 128 * 1120)] ]),
    facesBuffer: borrow('faces', 3088), tiles, primary: Array.from({ length: 4 }, (_, i) => texture('primary-' + i)),
    colors: { temp: texture('temp'), scratch: texture('scratch') }, demand: texture('demand'),
    outputs: Object.fromEntries(['base', 'reflection', 'reflectionHit0', 'reflectionHit2', 'status'].map(k => [k, texture(k)])),
    saveSource: async (name, code) => saved.push({ name, code }) };
  return { args, owned, borrowed, groups, trace, saved, encoder, sceneGroup, get fences() { return fences; } };
}

test('actual source setup binds output15 explicitly, preserves all borrowed resources and owns only two scratch buffers', async () => {
  const f = fixture(), owner = await createWebGPUPlanarOpticalLayers(f.args);
  assert.deepEqual(f.owned.map(b => b.size), [128 * 128 * 96, 128 * 128 * 16]);
  const outputs = f.groups.filter(g => g.layout.entries.length === 1 && g.layout.entries[0].binding === 15);
  assert.equal(outputs.length, 2);
  outputs.forEach((g, i) => { assert.equal(g.entries[0].binding, 15); assert.equal(g.entries[0].resource.buffer, f.owned[i]); });
  // This strict fake rejects the original generic binding0 regression.
  assert.throws(() => f.args.device.createBindGroup({ layout: outputs[0].layout,
    entries: [{ binding: 0, resource: { buffer: f.owned[0] } }] }), /Exact bindings/);
  assert.deepEqual(f.saved.map(s => s.name), ['layer-compact', 'layer-glossy', 'layer-unpack']);
  assert.match(f.saved[0].code, /let outputIndex=recordIndex\*6u/);
  await owner.dispose(); assert.ok(f.owned.every(b => b.destroyed === 1)); assert.ok(f.borrowed.every(b => b.destroyed === 0));
  await owner.dispose(); assert.ok(f.owned.every(b => b.destroyed === 1));
});

test('each shaded tile probes Specular then Glossy then unpacks before the caller reuses records', async () => {
  const f = fixture(), owner = await createWebGPUPlanarOpticalLayers(f.args);
  for (const index of [0, 1]) {
    f.trace.push(['caller-shaded', index]); owner.encodeTile({ encoder: f.encoder, sceneGroup: f.sceneGroup, index });
    f.trace.push(['caller-reuse', index]);
  }
  const dispatches = f.trace.filter(e => e[0] === 'dispatch');
  assert.deepEqual(dispatches.map(e => e.slice(1, 5)), [16, 2].flatMap(n => [
    ['specularPlanarSourcesMain', n, n, 1], ['glossyOpticalEligibilityMain', n, n, 1], ['opticalLayersMain', n, n, 1] ]));
  for (let index = 0; index < 2; index++) {
    const start = f.trace.findIndex(e => e[0] === 'caller-shaded' && e[1] === index);
    const end = f.trace.findIndex(e => e[0] === 'caller-reuse' && e[1] === index);
    assert.equal(f.trace.slice(start, end).filter(e => e[0] === 'begin').length, 3);
    assert.equal(f.trace.slice(start, end).filter(e => e[0] === 'end').length, 3);
    for (const d of dispatches.slice(index * 3, index * 3 + 2)) {
      const records = d[5].get(2).entries;
      assert.equal(records.find(e => e.binding === 1).resource.buffer, f.args.tiles[index].tileBuffer);
      assert.equal(records.find(e => e.binding === 0).resource.buffer, f.args.records.get(d[1].startsWith('specular') ? 'specular' : 'glossy'));
    }
  }
  await owner.dispose();
});

test('dispose closes encoding immediately but successful fence precedes scratch destruction', async () => {
  const fence = deferred(), f = fixture({ fence }), owner = await createWebGPUPlanarOpticalLayers(f.args);
  const disposal = owner.dispose(); assert.ok(f.owned.every(b => b.destroyed === 0));
  assert.throws(() => owner.encodeTile({ encoder: f.encoder, sceneGroup: f.sceneGroup, index: 0 }), /Live optical tile/);
  assert.equal(f.trace.length, 0); await Promise.resolve(); assert.equal(f.fences, 1); fence.resolve(); await disposal;
  assert.ok(f.owned.every(b => b.destroyed === 1)); assert.ok(f.borrowed.every(b => b.destroyed === 0));
});

test('setup errors clean every allocated scratch buffer without destroying borrowed inputs', async () => {
  for (const failure of [{ bufferFailure: 2 }, { compileFailure: 1 }, { compileFailure: 2 }, { groupFailure: 1 }]) {
    const f = fixture(failure); await assert.rejects(createWebGPUPlanarOpticalLayers(f.args), /Injected/);
    assert.ok(f.owned.length > 0); assert.ok(f.owned.every(b => b.destroyed === 1));
    assert.ok(f.borrowed.every(b => b.destroyed === 0));
  }
});

test('rejected retirement fence destroys nothing, closes encoding and permits a fresh successful disposal retry', async () => {
  const first = deferred(), second = deferred();
  const f = fixture({ fenceSequence: [first, second] }), owner = await createWebGPUPlanarOpticalLayers(f.args);
  const rejected = assert.rejects(owner.dispose(), /Injected fence failure/);
  first.reject(Error('Injected fence failure')); await rejected;
  assert.equal(f.fences, 1); assert.ok(f.owned.every(b => b.destroyed === 0));
  assert.ok(f.borrowed.every(b => b.destroyed === 0));
  assert.throws(() => owner.encodeTile({ encoder: f.encoder, sceneGroup: f.sceneGroup, index: 0 }), /Live optical tile/);
  assert.equal(f.trace.length, 0);
  const retry = owner.dispose(); await Promise.resolve(); assert.equal(f.fences, 2);
  assert.ok(f.owned.every(b => b.destroyed === 0));
  second.resolve(); await retry;
  assert.ok(f.owned.every(b => b.destroyed === 1)); assert.ok(f.borrowed.every(b => b.destroyed === 0));
  await owner.dispose(); assert.ok(f.owned.every(b => b.destroyed === 1));
});

test('one throwing destroy still attempts both buffers, retaining only the failed resource for retry', async () => {
  const f = fixture(), owner = await createWebGPUPlanarOpticalLayers(f.args);
  let failed;
  for (const buffer of f.owned) {
    const destroy = buffer.destroy.bind(buffer); buffer.attempts = 0;
    buffer.destroy = () => {
      buffer.attempts++;
      if (!failed) { failed = buffer; throw Error('Injected destroy failure'); }
      destroy();
    };
  }
  const containsFailure = error => error.message.includes('Injected destroy failure')
    || (Array.isArray(error.errors) && error.errors.some(containsFailure));
  await assert.rejects(owner.dispose(), containsFailure);
  assert.ok(f.owned.every(b => b.attempts === 1), 'Destroy failure cannot skip the other buffer');
  assert.equal(failed.destroyed, 0);
  const succeeded = f.owned.find(b => b !== failed); assert.equal(succeeded.destroyed, 1);
  assert.throws(() => owner.encodeTile({ encoder: f.encoder, sceneGroup: f.sceneGroup, index: 0 }), /Live optical tile/);
  await owner.dispose();
  assert.equal(failed.attempts, 2); assert.equal(failed.destroyed, 1);
  assert.equal(succeeded.attempts, 1); assert.equal(succeeded.destroyed, 1);
  assert.ok(f.borrowed.every(b => b.destroyed === 0));
  await owner.dispose(); assert.equal(failed.attempts, 2); assert.equal(succeeded.attempts, 1);
});
