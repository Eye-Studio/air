import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createWebGPUOpticalCameraGraph } from '../rhi/webgpu-optical-camera-graph.mjs';
import { planOpticalReactiveSupport } from '../engine/render/optical-reactive-plan.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';
import { packOpticalMotionFrame } from '../engine/render/optical-motion-frame.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { createOpticalPassProfiler, summarizeOpticalPassTimestamps, summarizeOpticalWholeTimestamps } from './helpers/optical-pass-profiler.mjs';

const W = 960, H = 544, FRAMES = 12, WARMUP = 4;
const sha = b => createHash('sha256').update(b).digest('hex');
const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Fresh shader execution from authenticated geometry/material inputs. Retained
 * radiance is NEVER an input. No browser presentation or whole-game FPS claim. */
export async function run([modulePath, output, transportPass = 'staged', measurement = 'stages', bindingCache = 'off', primary = 'tiled']) {
  assert.ok(['view', 'staged'].includes(transportPass) && ['stages', 'whole', 'convergence'].includes(measurement) && ['off', 'on'].includes(bindingCache) && ['view', 'tiled'].includes(primary));
  const perPass = measurement === 'stages';
  const convergence = measurement === 'convergence';
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, inputs = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  for (const path of ['tools/optical-live-budget-gpu.mjs', 'tools/helpers/optical-pass-profiler.mjs',
    'rhi/webgpu-optical-camera-graph.mjs', 'rhi/webgpu-aperture-transport.mjs', 'rhi/webgpu-optical-temporal-owner.mjs',
    'engine/render/optical-live-plan.mjs', 'engine/render/optical-reactive-plan.mjs'])
    await save(`source-${path.replaceAll('/', '__')}.txt`, await readFile(new URL('../' + path, import.meta.url)));
  const root = new URL('../docs/evidence/optical-live-graph-20261108/', import.meta.url), index = JSON.parse(await readFile(new URL('index.json', root)));
  const input = async name => {
    const pin = index.artifacts[name]; assert.ok(pin, name);
    const stored = await readFile(new URL(pin.file, root)); assert.equal(sha(stored), pin.storedSha256);
    const bytes = pin.compressed ? gunzipSync(stored) : stored; assert.equal(sha(bytes), pin.sha256);
    inputs[name] = { archive: 'optical-live-graph-20261108', bytes: bytes.length, sha256: sha(bytes) }; return bytes;
  };
  const typed = (bytes, Type) => new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const uniform = await input('input-scene-uniform.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  const packet = await input('pose0-packet.bin'), positions = typed(await input('pose0-positions.bin'), Float32Array), indices = typed(await input('indices.bin'), Uint32Array);
  const vertexCount = positions.length / 3; assert.equal(indices.length / 3, 94800);
  const textures = await Promise.all(['color', 'normal', 'roughness'].map(async role => ({ role, png: PNG.sync.read(await input(`texture-${role}.png`)) })));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter); assert.ok(adapter.features.has('timestamp-query'), 'Hardware timestamps required; no wall-time substitution');
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const owned = new Set(), errors = []; let graph, closing = false, failure;
    const own = r => (owned.add(r), r), destroy = r => { r.destroy(); owned.delete(r); };
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (data, usage) => {
      const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
    };
    try {
      device.pushErrorScope('validation');
      const write = (at, values) => values.forEach((v, i) => uniform.writeFloatLE(v, at + i * 4));
      write(0, [W, H, 0, 0]); write(16, [0, 0, 0, 60]); uniform.writeFloatLE(.3, 40); uniform.writeFloatLE(4, 44);
      write(64, [0, 1, 1, 3]); write(288, [0, 0, 1, 0]); write(304, [1, 0, 0, 0]); write(320, [0, 1, 0, 1]);
      // The archived source uniforms contain the same canonical BVH offsets;
      // select the posed packet's offsets from its executed source snapshot.
      const poseUniform = await input('frame67-uniform.bin');
      uniform.writeFloatLE(poseUniform.readFloatLE(392), 392); uniform.writeFloatLE(poseUniform.readFloatLE(396), 396);
      write(432, [0, 0, 0, 60]); write(448, [0, 0, 1, 1]); write(464, [1, 0, 0, -1]); write(480, [0, 1, 0, 0]);
      await save('scene-uniform.bin', uniform);
      const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
      const sceneBuffers = new Map([[0, buffer(uniform, ub)], [1, buffer(spheres, storage)], [6, buffer(boxes, storage)], [7, buffer(packet, storage)]]);
      for (const binding of [12, 16, 17]) sceneBuffers.set(binding, buffer(await input(`input-scene-binding${binding}.bin`), storage));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, await input('input-dummy-texture.bin'), { bytesPerRow: 4 }, [1, 1]);
      const mapped = new Map();
      for (const { role, png } of textures) {
        const texture = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })), flipped = Buffer.alloc(png.data.length);
        for (let y = 0; y < png.height; y++) png.data.copy(flipped, y * png.width * 4, (png.height - 1 - y) * png.width * 4, (png.height - y) * png.width * 4);
        device.queue.writeTexture({ texture }, flipped, { bytesPerRow: png.width * 4 }, [png.width, png.height]);
        mapped.set({ color: 8, normal: 9, roughness: 11 }[role], texture.createView());
      }
      const layout = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } } : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const sceneGroup = device.createBindGroup({ layout, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
        resource: sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : mapped.get(binding) ?? dummy.createView() })) });
      const previous = createCharacterPreviousGeometry({ indices, vertexCount }); previous.update({ positions, poseGeneration: 0 });
      const previousBuffer = buffer(previous.data, storage), policyBuffer = buffer(16, ub);
      const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass'))), profiler = createOpticalPassProfiler(device);
      graph = createWebGPUOpticalCameraGraph({ device: profiler.device, h,
        params: { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false },
        features: { reflections: true, glossy: true }, sceneLayout: layout, width: W, height: H, inspect: true, transportPass, bindingCache: bindingCache === 'on', fullViewPrimary: primary === 'view',
        saveSource: (id, code) => save(`${id}.wgsl`, code) });
      const prepareStart = performance.now(); await graph.prepare({ enabled: true }); const preparationMs = performance.now() - prepareStart;
      const before = graph.getStatus(), records = [], maxPasses = perPass ? graph.plan.tileCount * 16 + graph.plan.reactiveStepCount + 8 : 2;
      const camera = { position: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], width: W, height: H, fov: 60, apertureDiameter: .3, focusDistance: 4, ySign: -1 };
      let final = {}, maxMeanError = null;
      const reference = convergence ? new Float64Array(W * H * 3) : null;
      for (let f = 0; f < FRAMES; f++) {
        previous.update({ positions, poseGeneration: f }); device.queue.writeBuffer(previousBuffer, 0, previous.data.buffer, 0, previous.uploadBytes);
        device.queue.writeBuffer(policyBuffer, 0, packOpticalMotionFrame({ currentGeneration: f + 1, previousGeneration: f, topologyId: previous.topologyId, enabled: true, staticWorld: true, spheres: true }));
        const reactivePlan = planOpticalReactiveSupport({ camera, previousCamera: camera, maxDilationRadius: graph.reactiveDilationLimit, historyAvailable: f > 0, sceneClearanceLowerBound: .5, dynamicBounds: [],
          lights: [{ min: [-1, 2, -.5], max: [-1, 2, -.5] }], receiverPlanes: [{ normal: [0, 1, 0], constant: .55 }], planesComplete: true,
          features: { reflections: true, indirect: false, transmission: false, participatingMedia: false } });
        device.pushErrorScope('validation');
        const queries = Array.from({ length: Math.ceil(maxPasses / 2048) }, (_, i) => own(device.createQuerySet({ type: 'timestamp', count: Math.min(2048, maxPasses - i * 2048) * 2 })));
        const queryBuffer = buffer(maxPasses * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC), readQuery = buffer(maxPasses * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const rawEncoder = device.createCommandEncoder(), tracked = perPass ? profiler.wrap(rawEncoder, queries, maxPasses) : { encoder: rawEncoder, passes: [] };
        if (!perPass) rawEncoder.beginComputePass({ timestampWrites: { querySet: queries[0], beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } }).end();
        const start = performance.now();
        const ticket = graph.encode({ encoder: tracked.encoder, sceneGroup,
          frame: { generation: f + 1, viewId: 'budget', sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1 },
          sequence: { sampleIndex: f, count: 64, seed: 0 }, guidePolicyBuffer: policyBuffer, previousGeometryBuffer: previousBuffer, reactivePlan });
        const encodeMs = performance.now() - start;
        if (!perPass) rawEncoder.beginComputePass({ timestampWrites: { querySet: queries[0], beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } }).end();
        const count = perPass ? tracked.passes.length : 2; assert.ok(count > 0 && count <= maxPasses);
        for (let i = 0; i < queries.length; i++) {
          const active = Math.min(2048, count - i * 2048); if (active > 0) rawEncoder.resolveQuerySet(queries[i], 0, active * 2, queryBuffer, i * 2048 * 16);
        }
        rawEncoder.copyBufferToBuffer(queryBuffer, 0, readQuery, 0, count * 16);
        const reads = (f === FRAMES - 1 ? Object.entries({ ...ticket.inspection, display: ticket.output }) : convergence ? [['sample', ticket.inspection.sample]] : []).map(([name, texture]) => {
          const bpp = { rgba32float: 16, rgba16float: 8, rgba8unorm: 4 }[texture.format], row = Math.ceil(W * bpp / 256) * 256;
          const b = buffer(row * H, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
          rawEncoder.copyTextureToBuffer({ texture }, { buffer: b, bytesPerRow: row }, [W, H]); return { name, b, bpp, row };
        });
        const finishStart = performance.now(), commands = rawEncoder.finish(), finishMs = performance.now() - finishStart;
        device.queue.submit([commands]); await ticket.afterSubmit(device.popErrorScope());
        await readQuery.mapAsync(GPUMapMode.READ); let timing;
        try { const bytes = Buffer.from(new Uint8Array(readQuery.getMappedRange()).slice(0, count * 16)); await save(`frame${f + 1}-timestamps.bin`, bytes); timing = perPass ? summarizeOpticalPassTimestamps(bytes, tracked.passes) : summarizeOpticalWholeTimestamps(bytes); }
        finally { readQuery.unmap(); }
        records.push({ frame: f + 1, encodeMs, finishMs, global: reactivePlan.global, ...timing });
        for (const { name, b, bpp, row } of reads) {
          await b.mapAsync(GPUMapMode.READ);
          try { const bytes = new Uint8Array(b.getMappedRange()); final[name] = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(bytes.subarray(y * row, y * row + W * bpp)))); }
          finally { b.unmap(); destroy(b); }
          await save(f === FRAMES - 1 ? `final-${name}.bin` : `frame${f + 1}-${name}.bin`, final[name]);
          if (convergence && name === 'sample' && f >= 1) for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) {
            const value = decodeHalf(final[name].readUInt16LE(i * 8 + c * 2)); assert.ok(Number.isFinite(value));
            reference[i * 3 + c] += value / (FRAMES - 1);
          }
        }
        queries.forEach(destroy); destroy(queryBuffer); destroy(readQuery);
      }
      const png = new PNG({ width: W, height: H }), expectedCount = records.at(-1).global ? 1 : FRAMES - 1;
      if (convergence) { assert.equal(expectedCount, FRAMES - 1, 'Convergence cannot pass through unconditional FULL fallback'); maxMeanError = 0; }
      let maxMotion = 0, reactivePixels = 0;
      for (let i = 0; i < W * H; i++) {
        assert.equal(final.mean.readFloatLE(i * 16 + 12), expectedCount);
        assert.equal(final.display.readUInt16LE(i * 8 + 6), final.sample.readUInt16LE(i * 8 + 6));
        maxMotion = Math.max(maxMotion, Math.hypot(decodeHalf(final.motion.readUInt16LE(i * 8)), decodeHalf(final.motion.readUInt16LE(i * 8 + 2))));
        reactivePixels += final.reactive[i * 4] > 0;
        for (let c = 0; c < 3; c++) {
          const value = final.mean.readFloatLE(i * 16 + c * 4); assert.ok(Number.isFinite(value) && value >= 0);
          if (convergence) {
            const error = Math.abs(value - reference[i * 3 + c]); maxMeanError = Math.max(maxMeanError, error);
            assert.ok(error <= 64 * 2 ** -23 * Math.max(1, reference[i * 3 + c]), 'Fresh aperture mean must match independent F64 accumulation');
          }
          png.data[i * 4 + c] = Math.round(255 * (value / (1 + value)) ** (1 / 2.2));
        }
        png.data[i * 4 + 3] = 255;
      }
      assert.equal(maxMotion, 0); assert.equal(reactivePixels, records.at(-1).global ? W * H : 0); await save('preview.png', PNG.sync.write(png));
      if (convergence) await save('fresh-reference-f64.bin', reference);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      const measured = records.slice(WARMUP), names = Object.keys(measured[0].groups), beforeDispose = graph.getStatus();
      const medians = { wholeGpuMs: median(measured.map(r => r.wholeGpuMs)), passGpuMs: perPass ? median(measured.map(r => r.passGpuMs)) : null,
        betweenPassMs: perPass ? median(measured.map(r => r.betweenPassMs)) : null, encodeMs: median(measured.map(r => r.encodeMs)), finishMs: median(measured.map(r => r.finishMs)),
        groups: Object.fromEntries(names.map(name => [name, median(measured.map(r => r.groups[name]?.gpuMs ?? 0))])) };
      await graph.dispose();
      return { executionPassed: true, size: [W, H], frames: FRAMES, warmupFrames: WARMUP, tileCount: graph.plan.tileCount, transportPass, measurement, bindingCache, primary,
        characterTriangles: 94800, freshTransport: true, retainedHdrInputs: false, preparationMs, before, beforeDispose, afterDispose: graph.getStatus(),
        adapter: adapter.info, records, medians, errors, maxMotion, reactivePixels, expectedCount, staticAccumulationAccepted: expectedCount > 1, maxMeanError,
        ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
        scope: `960x544 fresh dry point-lit optical graph, full character and reflection roles; ${perPass ? 'per-pass timestamps and instrumented CPU encode' : 'whole-region timestamps and unwrapped CPU encode'}. No ordinary game, world/line/water/native parity, motion quality or presentation FPS acceptance.` };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = []; if (graph) try { await graph.dispose(); } catch (e) { cleanup.push(e); }
      for (const resource of owned) try { resource.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Budget GPU destruction deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Optical budget cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, inputs, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: report.executionPassed, size: report.size, frames: report.frames, tileCount: report.tileCount, medians: report.medians,
    staticAccumulationAccepted: report.staticAccumulationAccepted, expectedCount: report.expectedCount, maxMeanError: report.maxMeanError, errors: report.errors }));
  return { ...report, inputs, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).catch(error => { console.error(error?.message ?? String(error)); if (error?.stack) console.error(error.stack); process.exitCode = 1; });
