import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { installTransportWorkloadHost } from '../tools/candidates/transport-workload-host.mjs';
import { encodeTransportWorkload, decodeTransportWorkload, extractSpecularTileRays } from '../tools/candidates/transport-workload-binary.mjs';
import { encodeAtmosphereWorkload, decodeAtmosphereWorkload } from '../tools/candidates/atmosphere-workload.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { manifest: factory, ray } = await loadRayTransport('specular');
const graph = factory.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
const scripts = await Promise.all(['glass-transport-plan.js', 'webgpu-glass-transport.js', 'webgpu-uniforms.js']
  .map(name => readFile(new URL('../rhi/' + name, import.meta.url), 'utf8')));
globalThis.GPUBufferUsage = { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
globalThis.GPUMapMode = { READ: 1 };
const location = { hostname: 'localhost', pathname: '/ground/',
  search: '?qa=planet-shadows&gpuStagePerf=specular&framePerf=1&gpuPassPerf=1' };

function element(tag) {
  return { tag, style: {}, children: [], listeners: {}, disabled: false,
    append(...children) { this.children.push(...children); }, setAttribute() {},
    addEventListener(name, callback) { this.listeners[name] = callback; },
    click() { return this.listeners.click?.(); } };
}

async function setup({ encode = encodeTransportWorkload, failSubmit = false, solar = false, mismatchPrepare = false, terrain = false } = {}) {
  const body = element('body'), events = {}, made = [], calls = [], copies = [];
  let submitted = false, relief, terrainBuffer, transport, pipelines, buffers, rendererDisposed = false;
  const document = { body, createElement: element, addEventListener(name, callback) { events[name] = callback; } };
  const device = Object.freeze({ limits: {}, lost: new Promise(() => {}),
    queue: Object.freeze({ writeBuffer(buffer, offset, data) {
      assert.equal(this, device.queue, 'queue facade must preserve receiver');
      new Uint8Array(buffer.data, offset, data.byteLength).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    } }),
    createBuffer(descriptor) {
      assert.equal(this, device, 'device facade must preserve receiver');
      const data = new ArrayBuffer(descriptor.size);
      const buffer = { ...descriptor, data, mapState: descriptor.mappedAtCreation ? 'mapped' : 'unmapped', destroyed: false,
        async mapAsync() { assert.ok(submitted, 'readback must follow submit'); this.mapState = 'mapped'; },
        getMappedRange() { assert.equal(this.mapState, 'mapped'); return data; },
        unmap() { this.mapState = 'unmapped'; }, destroy() { this.destroyed = true; this.mapState = 'unmapped'; } };
      made.push(buffer); return buffer;
    },
    createBindGroup(descriptor) { assert.equal(this, device); return Object.freeze(descriptor); },
  });
  const encoder = Object.freeze({
    beginComputePass(descriptor) {
      assert.equal(this, encoder);
      let group;
      const pass = Object.freeze({
        setPipeline(pipeline) { assert.equal(this, pass); calls.push(['pipeline', pipeline.code]); },
        setBindGroup(index, value, offsets) {
          assert.equal(this, pass); calls.push(['group', index, value, offsets]); if (index === 2) group = value;
        },
        dispatchWorkgroups(...args) { assert.equal(this, pass); calls.push(['dispatch', ...args]); },
        end() {
          assert.equal(this, pass); calls.push(['end', descriptor.label]);
          if (descriptor.label === 'specular-stage-specularPrepare') {
            // Simulate only the Prepare write; no shader/GPU execution is claimed.
            const data = group.entries.find(e => e.binding === 0).resource.buffer.data;
            const view = new DataView(data);
            const offset = (type, name) => graph.manifest.layouts[type].members.find(member => member.name === name).offset;
            const base = offset('SpecularCompactPixel', 'base');
            const offsets = { isSpecular: offset('SpecularCompactPixel', 'isSpecular'),
              ...Object.fromEntries(['applyReflection', 'reflOrigin', 'reflDir']
                .map(name => [name, base + offset('SpecularStageBase', name)])) };
            view.setFloat32(offsets.isSpecular, 1, true);
            view.setFloat32(offsets.applyReflection, 1, true);
            [1, -0, 3].forEach((value, i) => view.setFloat32(offsets.reflOrigin + i * 4, value, true));
            [0, 1, 0].forEach((value, i) => view.setFloat32(offsets.reflDir + i * 4, value, true));
          }
          if (descriptor.label === 'specular-stage-specularLighting') {
            const data = group.entries.find(e => e.binding === 0).resource.buffer.data;
            const leaf = graph.manifest.layouts.SpecularCompactPixel.members.find(m => m.name === 'leaf').offset;
            const color = graph.manifest.layouts.SpecularContinuationLeaf.members.find(m => m.name === 'color').offset;
            new DataView(data).setFloat32(leaf + color, 123.0, true);
          }
        },
      });
      return pass;
    },
    copyBufferToBuffer(from, start, to, offset, size) {
      assert.equal(this, encoder); calls.push(['copy', from.label, start, size]);
      assert.ok(from.usage & GPUBufferUsage.COPY_SRC, 'actual copied buffers need COPY_SRC');
      copies.push(() => new Uint8Array(to.data, offset, size).set(new Uint8Array(from.data, start, size)));
    },
  });
  const window = {};
  const context = vm.createContext({ window, location, URLSearchParams, GPUBufferUsage });
  for (const script of scripts) vm.runInContext(script, context);
  window.EngineRayPassManifest = Object.freeze({ buildSpecularTransportWGSL() { return graph; } });
  window.EngineWebGPUSceneBuffers = Object.freeze({ createWebGPUSceneBuffers(gpu, options) {
    assert.equal(options.pointTraceSummary, false);
    relief = gpu.createBuffer({ label: 'global-relief', size: 64, usage: GPUBufferUsage.STORAGE });
    if (terrain) {
      terrainBuffer = gpu.createBuffer({ label: 'terrain-patch', size: 128, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      gpu.queue.writeBuffer(terrainBuffer, 0, new Uint8Array(128).fill(4));
    }
    const owner = Object.freeze({ get globalReliefBuffer() { return relief; },
      get terrainBuffer() { return terrainBuffer; },
      updateTerrain(data, offset = 0) { assert.equal(this, owner); gpu.queue.writeBuffer(terrainBuffer, offset, data); },
      uploadGlobalRelief(packet) { assert.equal(this, owner); gpu.queue.writeBuffer(relief, 0, packet); },
      prepareGlobalRelief(packet) {
        assert.equal(this, owner); const previous = relief;
        const candidate = gpu.createBuffer({ label: 'global-relief-candidate', size: packet.byteLength, usage: GPUBufferUsage.STORAGE });
        gpu.queue.writeBuffer(candidate, 0, packet);
        const transaction = Object.freeze({ commit() { assert.equal(this, transaction); relief = candidate; },
          rollback() { assert.equal(this, transaction); relief = previous; },
          dispose() { assert.equal(this, transaction); candidate.destroy(); } });
        return transaction;
      },
      setScene() { assert.equal(this, owner); }, dispose() { assert.equal(this, owner); relief.destroy(); terrainBuffer?.destroy(); },
    });
    return owner;
  } });
  const cache = Object.freeze({ async getCompute(gpu, descriptor) {
    assert.equal(this, cache); assert.equal(gpu, device); assert.equal(typeof descriptor.code, 'string');
    calls.push(['compile', descriptor.code]); return Object.freeze({ code: descriptor.code });
  } });
  window.EngineWebGPUProPipelines = Object.freeze({ async createWebGPUProRenderPipelines(gpu, options) {
    const actual = window.EngineRayPassManifest.buildSpecularTransportWGSL();
    return { specularPrepare: await options.pipelineCache.getCompute(gpu, { code: actual.files['specular-prepare.wgsl'] + (mismatchPrepare ? '\n// unmatched Prepare' : '') }),
      specularExpand: await options.pipelineCache.getCompute(gpu, { code: actual.files['specular-expand.wgsl'] }),
      ...(solar ? {
        specularLighting: await options.pipelineCache.getCompute(gpu, { code: actual.files['specular-lighting.wgsl'] }),
        specularSolarLighting: await options.pipelineCache.getCompute(gpu, { code: actual.files['specular-solar-lighting.wgsl'] }),
      } : {}) };
  } });
  window.EngineWebGPURHI = Object.freeze({ async createWebGPURHI() {
    buffers = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { pointTraceSummary: false });
    buffers.uploadGlobalRelief(new Float32Array(16));
    pipelines = await window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, { sceneBuffers: buffers, pipelineCache: cache });
    transport = window.EngineWebGPUGlassTransport.createWebGPUTransport({ device, layouts: { write: {}, read: {} },
      recordStride: 384, targetWidth: 2, targetHeight: 1, label: 'specular',
      stages: [{ id: 'specularPrepare' }, { id: 'specularExpand', readonly: true },
        ...(solar ? [{ id: 'specularLighting' }, { id: 'specularSolarLighting' }] : [])] });
    const renderer = Object.freeze({ marker: 17,
      beginFrame() { assert.equal(this, renderer); submitted = false; transport.beginFrame(); },
      endFrame() { assert.equal(this, renderer); if (failSubmit) throw Error('submit failed');
        for (const copy of copies.splice(0)) copy(); submitted = true; },
      resize() { assert.equal(this, renderer); },
      dispose() { assert.equal(this, renderer); rendererDisposed = true; transport.dispose(); buffers.dispose(); },
    });
    return renderer;
  } });
  const host = installTransportWorkloadHost({ window, document, location, encodeTransportWorkload: encode,
    extractSpecularTileRays, buildInfo: { revision: 'test' }, captureTerrain: terrain,
    ...(solar ? { capturePoint: 'after-specularLighting', summarizeWorkload: () => ({ counts: { tested: 1 }, scope: 'test' }) } : {}) });
  events.DOMContentLoaded();
  const capture = body.children[0].children.find(child => child.textContent === (terrain ? 'Capture atmosphere inputs' : solar ? 'Capture Solar inputs' : 'Capture actual rays'));
  const renderer = await window.EngineWebGPURHI.createWebGPURHI();
  const vector = { x: 0, y: 0, z: 0 }, color = { r: 1, g: 1, b: 1 };
  const frame = { lightPos: vector, lightColor: color, playerLightPos: vector, playerLightColor: color,
    sunDir: vector, atmosphereColor: color };
  const uniformData = new Float32Array(128);
  function draw({ view = {}, beforeSubmit = () => {} } = {}) {
    renderer.beginFrame({});
    window.EngineWebGPUUniforms.writeWebGPUUniforms({ device, uniformData, frame,
      view: { resolutionWidth: 2, resolutionHeight: 1, eyeOffsetX: 0, camPos: vector, bodyCenter: vector, ...view },
      viewCameraBasis: () => ({ forward: vector, right: vector, up: vector }),
      buffer: { data: new ArrayBuffer(512) }, terrainTileUniform: [0, 0, 0, 0] });
    transport.encode(encoder, pipelines, 'scene-group', 'effects-group', 2, 1, 0);
    beforeSubmit(); renderer.endFrame();
  }
  return { host, renderer, draw, capture, made, calls, buffers, uniformData,
    reopen: () => window.EngineWebGPURHI.createWebGPURHI(),
    get disposed() { return rendererDisposed; } };
}

test('real transport and uniform APIs capture through frozen facades with the actual cache/encode signatures', async t => {
  let snapshot;
  const h = await setup({ encode: async input => { snapshot = input; return encodeTransportWorkload(input); } });
  t.after(() => h.renderer.dispose());
  assert.equal(h.renderer.marker, 17);
  h.draw(); const pending = h.capture.click(); h.draw({ view: { width: 2, height: 1 } }); await pending;
  assert.equal(h.host.getStatus().phase, 'saved', h.host.getStatus().message);
  assert.equal(snapshot.metadata.viewWidth, 2); assert.equal(snapshot.metadata.viewHeight, 1);
  assert.equal(snapshot.metadata.frameSerial, 2);
  assert.deepEqual(new Float32Array(snapshot.sections.uniforms.buffer).slice(0, 3), new Float32Array([2, 1, 0]));
  h.uniformData.fill(99);
  assert.equal(new Float32Array(snapshot.sections.uniforms.buffer)[0], 2, 'uniform bytes must be detached');
  const decoded = await decodeTransportWorkload(await encodeTransportWorkload(snapshot));
  assert.deepEqual(decoded.sections.tile, new Uint8Array(new Uint32Array([0, 0, 2, 1]).buffer));
  assert.equal(extractSpecularTileRays({ ...decoded.sections, manifest: decoded.metadata.manifest }).rays.length, 8);
  const copyIndex = h.calls.findIndex(call => call[0] === 'copy');
  assert.deepEqual(h.calls[copyIndex - 1], ['end', 'specular-stage-specularPrepare']);
  assert.deepEqual(h.calls.slice(copyIndex, copyIndex + 3).map(call => call.slice(1)),
    [['specular-tile-scratch', 0, 768], ['specular-tile-parameters', 0, 16], ['global-relief', 0, 64]]);
  assert.ok(h.calls.some(call => call[0] === 'group' && call[1] === 0 && call[2] === 'scene-group'));
  assert.ok(h.calls.some(call => call[0] === 'group' && call[1] === 1 && call[2] === 'effects-group'));
  assert.ok(h.made.filter(b => /^(global-relief|specular-tile)/.test(b.label)).every(b => b.usage & GPUBufferUsage.COPY_SRC));
  assert.ok(h.made.filter(b => b.label === 'transport-workload-readback').every(b => b.destroyed));
  const fallbackCapture = h.capture.click(); h.draw(); await fallbackCapture;
  assert.equal(h.host.getStatus().phase, 'saved', h.host.getStatus().message);
  assert.equal(snapshot.metadata.viewWidth, 2, 'resolutionWidth is the actual uniform-view fallback');
  assert.equal(snapshot.metadata.viewHeight, 1, 'resolutionHeight is the actual uniform-view fallback');
});

test('atmosphere host records every terrain queue write and snapshots complete capacity after Lighting', async t => {
  let snapshot, encoded;
  const h = await setup({ solar: true, terrain: true, encode: async input => {
    snapshot = input; encoded = await encodeAtmosphereWorkload(input); return encoded;
  } });
  t.after(() => h.renderer.dispose());
  h.buffers.updateTerrain(new Uint8Array([9, 8, 7, 6]), 4);
  h.draw(); const pending = h.capture.click(); h.draw();
  h.buffers.updateTerrain(new Uint8Array([99]), 0);
  await pending;
  assert.equal(h.host.getStatus().phase, 'saved', h.host.getStatus().message);
  assert.equal(snapshot.metadata.terrainVersion, 2, 'post-submit writes cannot rewrite the captured generation');
  const decoded = await decodeAtmosphereWorkload(encoded);
  assert.equal(decoded.resourceScope, 'atmosphere-body');
  assert.equal(decoded.sections.terrain.length, 128);
  assert.equal(decoded.sections.terrain[0], 4);
  assert.deepEqual([...decoded.sections.terrain.slice(4, 8)], [9, 8, 7, 6]);
  assert.equal(decoded.sections.terrain[127], 4, 'unused allocated tail is also part of the snapshot');
  const copy = h.calls.findIndex(c => c[0] === 'copy');
  assert.deepEqual(h.calls[copy - 1], ['end', 'specular-stage-specularLighting']);
  assert.deepEqual(h.calls.slice(copy, copy + 4).map(c => c[1]),
    ['specular-tile-scratch', 'specular-tile-parameters', 'global-relief', 'terrain-patch']);
  assert.ok(h.made.filter(b => b.label === 'terrain-patch').every(b => b.usage & GPUBufferUsage.COPY_SRC));
});

test('atmosphere host rejects a terrain-only write between encode and submission', async t => {
  let saved = false;
  const h = await setup({ solar: true, terrain: true, encode: async input => { saved = true; return encodeAtmosphereWorkload(input); } });
  t.after(() => h.renderer.dispose());
  h.draw(); const pending = h.capture.click();
  h.draw({ beforeSubmit: () => h.buffers.updateTerrain(new Uint8Array([88]), 12) });
  await pending;
  assert.equal(saved, false);
  assert.equal(h.host.getStatus().phase, 'failed');
  assert.match(h.host.getStatus().message, /generation changed/);
  assert.ok(h.made.filter(b => b.label === 'transport-workload-readback').every(b => b.destroyed));
});

test('Solar input hook copies after actual Lighting end and before Solar with exact four source stages', async t => {
  let snapshot;
  const h = await setup({ solar: true, encode: async value => { snapshot = value; return new Uint8Array([1]); } });
  t.after(() => h.renderer.dispose());
  h.draw(); const pending = h.capture.click(); h.draw(); await pending;
  assert.equal(h.host.getStatus().phase, 'saved', h.host.getStatus().message);
  assert.equal(snapshot.metadata.capturePoint, 'after-specularLighting');
  assert.match(snapshot.metadata.scope, /post-Lighting.*not standalone Solar replay/);
  for (const [section, name] of [['lighting', 'specular-lighting.wgsl'], ['solar', 'specular-solar-lighting.wgsl']])
    assert.equal(new TextDecoder().decode(snapshot.sections[section]), graph.files[name]);
  const copyIndex = h.calls.findIndex(c => c[0] === 'copy');
  assert.deepEqual(h.calls[copyIndex - 1], ['end', 'specular-stage-specularLighting']);
  assert.ok(h.calls.slice(copyIndex + 3).some(c => c[0] === 'end' && c[1] === 'specular-stage-specularSolarLighting'));
  const leaf = graph.manifest.layouts.SpecularCompactPixel.members.find(m => m.name === 'leaf').offset;
  const color = graph.manifest.layouts.SpecularContinuationLeaf.members.find(m => m.name === 'color').offset;
  assert.equal(new DataView(snapshot.sections.scratch.buffer).getFloat32(leaf + color, true), 123.0);
  assert.deepEqual(h.host.getStatus().solarSummary, { counts: { tested: 1 }, scope: 'test' });
  assert.ok(h.made.filter(b => b.label === 'transport-workload-readback').every(b => b.destroyed));
});

test('Solar capture rejects a mismatched Prepare pipeline before publishing any borrowed-source snapshot', async t => {
  let encoded = false;
  const h = await setup({ solar: true, mismatchPrepare: true, encode: async () => { encoded = true; return new Uint8Array([1]); } });
  t.after(() => h.renderer.dispose());
  h.draw(); const pending = h.capture.click(); h.draw(); await pending;
  assert.equal(h.host.getStatus().phase, 'failed');
  assert.match(h.host.getStatus().message, /pipeline\/source owner not matched/);
  assert.equal(encoded, false);
  assert.equal(h.calls.some(c => c[0] === 'copy'), false);
});

test('frozen transaction commit/rollback/dispose are callable without changing their receiver', async t => {
  const h = await setup(); t.after(() => h.renderer.dispose());
  const previous = h.buffers.globalReliefBuffer, tx = h.buffers.prepareGlobalRelief(new Float32Array(32));
  tx.commit(); assert.notEqual(h.buffers.globalReliefBuffer, previous);
  tx.rollback(); assert.equal(h.buffers.globalReliefBuffer, previous);
  tx.dispose(); assert.ok(h.made.find(b => b.label === 'global-relief-candidate').destroyed);
});

test('resize and menu retirement settle armed requests; fresh RHI ownership can follow', async () => {
  for (const action of ['resize', 'dispose']) {
    const h = await setup(); h.draw(); const pending = h.capture.click();
    await h.renderer[action](); await pending;
    assert.equal(h.host.getStatus().phase, action === 'dispose' ? 'closed' : 'failed');
    assert.match(h.host.getStatus().message, /resized|closed|retired/);
    if (action !== 'dispose') await h.renderer.dispose();
    assert.ok(h.disposed);
    const next = await h.reopen();
    assert.equal(h.host.getStatus().phase, 'ready');
    await next.dispose();
  }
});

test('generation change after Prepare rejects readback and destroys staging buffers only', async t => {
  const h = await setup(); t.after(() => h.renderer.dispose());
  h.draw(); const pending = h.capture.click();
  h.draw({ beforeSubmit: () => h.buffers.setScene({}, {}) }); await pending;
  assert.match(h.host.getStatus().message, /generation changed/);
  assert.ok(h.made.filter(b => b.label === 'transport-workload-readback').every(b => b.destroyed));
  assert.equal(h.buffers.globalReliefBuffer.destroyed, false);
});

test('submission failure aborts before mapping and destroys only capture staging', async t => {
  const h = await setup({ failSubmit: true }); t.after(() => h.renderer.dispose());
  assert.throws(() => h.draw(), /submit failed/);
  const pending = h.capture.click();
  assert.throws(() => h.draw(), /submit failed/); await pending;
  assert.match(h.host.getStatus().message, /submit failed/);
  const staging = h.made.filter(b => b.label === 'transport-workload-readback');
  assert.equal(staging.length, 3);
  assert.ok(staging.every(b => b.destroyed && b.mapState === 'unmapped'));
  assert.equal(h.buffers.globalReliefBuffer.destroyed, false);
});

test('closing during asynchronous binary encoding must not publish a retired capture', async () => {
  let entered, finish;
  const encoding = new Promise(resolve => { entered = resolve; });
  const delayed = new Promise(resolve => { finish = resolve; });
  const h = await setup({ encode: async () => { entered(); return delayed; } });
  h.draw(); const pending = h.capture.click(); h.draw(); await encoding;
  await h.renderer.dispose(); assert.equal(h.host.getStatus().phase, 'closed');
  finish(new Uint8Array([1])); await pending;
  assert.equal(h.host.getStatus().phase, 'closed', 'retired async encoding must not overwrite menu state or latest download');
});
