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
import { createWebGPUOpticalCharacterInputs } from '../rhi/webgpu-optical-character-inputs.mjs';
import { planOpticalReactiveSupport } from '../engine/render/optical-reactive-plan.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';
import { packOpticalMotionFrame } from '../engine/render/optical-motion-frame.mjs';
import { loadCharacterVisibilityPose } from './helpers/character-visibility-reference.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 96, H = 64, N = W * H, sha = b => createHash('sha256').update(b).digest('hex');
const bounds = a => ({ min: [0, 1, 2].map(c => { let m = Infinity; for (let i = c; i < a.length; i += 3) m = Math.min(m, a[i]); return m; }), max: [0, 1, 2].map(c => { let m = -Infinity; for (let i = c; i < a.length; i += 3) m = Math.max(m, a[i]); return m; }) });
const camera = (position = [0, 0, 0], orbit = false) => {
  const x = orbit ? -.02 / Math.hypot(.02, 1) : 0, z = orbit ? 1 / Math.hypot(.02, 1) : 1;
  return { position, forward: [x, 0, z], right: [z, 0, -x], up: [0, 1, 0], width: W, height: H, fov: 60, apertureDiameter: .3, focusDistance: 4, ySign: -1 };
};
export async function run([modulePath, output, baselineArchive, bindingCache = 'off', sampling = 'dense', characterInputMode = 'direct']) {
  assert.ok(['off', 'on'].includes(bindingCache));
  assert.ok(['dense', 'all', 'empty'].includes(sampling));
  assert.ok(['direct', 'managed'].includes(characterInputMode));
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  let baseline, baselineIndex, comparedReadbacks = 0;
  if (baselineArchive) {
    assert.ok(isAbsolute(baselineArchive));
    baselineIndex = JSON.parse(await readFile(join(baselineArchive, 'index.json')));
    assert.equal(baselineIndex.mode, 'optical-live');
    const bytes = await readFile(join(baselineArchive, baselineIndex.artifacts['report.json'].file));
    assert.equal(sha(bytes), baselineIndex.artifacts['report.json'].sha256);
    baseline = JSON.parse(bytes); assert.equal(baseline.executionPassed, true);
  }
  const compare = async (name, actual) => {
    const pin = baselineIndex.artifacts[name]; assert.ok(pin, name);
    const stored = await readFile(join(baselineArchive, pin.file)); assert.equal(sha(stored), pin.storedSha256);
    const expected = pin.compressed ? gunzipSync(stored) : stored;
    assert.equal(sha(expected), pin.sha256); assert.deepEqual(actual, expected, `Borrowed-guide parity: ${name}`); comparedReadbacks++;
  };
  const root = new URL('../docs/evidence/aperture-frame-20261107/', import.meta.url), index = JSON.parse(await readFile(new URL('index.json', root)));
  const input = async name => { const p = index.artifacts[name], s = await readFile(new URL(p.file, root)); assert.equal(sha(s), p.storedSha256); const b = p.compressed ? gunzipSync(s) : s; assert.equal(sha(b), p.sha256); await save('input-' + name, b); return b; };
  const nominal = await input('scene-uniform.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  const poses = [await loadCharacterVisibilityPose(.4), await loadCharacterVisibilityPose(0)];
  assert.equal(poses[0].triangleCount, 94800); assert.deepEqual(poses[0].indices, poses[1].indices);
  for (const [i, pose] of poses.entries()) { await save(`pose${i}-packet.bin`, pose.packet.data); await save(`pose${i}-positions.bin`, pose.positions); }
  await save('indices.bin', poses[0].indices); await save('uv.bin', poses[0].uvs);
  for (let s = 0; s < 3; s++) { spheres.writeFloatLE(0, (s * 16 + 9) * 4); for (let c = 0; c < 3; c++) spheres.writeFloatLE(spheres.readFloatLE((s * 16 + c) * 4), (s * 16 + 12 + c) * 4); }
  spheres.writeFloatLE(.92, 7 * 4); spheres.writeFloatLE(.01, 8 * 4); boxes.writeFloatLE(.75, 15 * 4); boxes.writeFloatLE(.46, 19 * 4);
  const baseSphereX = spheres.readFloatLE(0), originalSpheres = Buffer.from(spheres); await save('scene-spheres.bin', spheres); await save('scene-boxes.bin', boxes);
  const material = JSON.parse(await readFile(new URL('../engine/character/material-textures.json', import.meta.url))), textures = [];
  for (const [binding, role] of [[8, 'color'], [9, 'normal'], [11, 'roughness']]) { const b = await readFile(new URL('../assets/character/textures/' + material[role], import.meta.url)); await save(`texture-${role}.png`, b); textures.push({ binding, png: PNG.sync.read(b) }); }
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const timestamp = adapter.features.has('timestamp-query'), device = await adapter.requestDevice({ requiredFeatures: timestamp ? ['timestamp-query'] : [], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const owned = [], errors = []; let graph, closing = false, failure, characterInputs; const own = r => (owned.push(r), r);
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message))); device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, uniformUsage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    try {
      device.pushErrorScope('validation');
      const sceneBuffers = new Map([[0, buffer(nominal, uniformUsage)], [1, buffer(spheres, storage)], [6, buffer(boxes, storage)], [7, buffer(poses[0].packet.data, storage)]]);
      for (const b of [12, 16, 17]) sceneBuffers.set(b, buffer(await input(`scene-binding${b}.bin`), storage));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })); device.queue.writeTexture({ texture: dummy }, await input('dummy-texture.bin'), { bytesPerRow: 4 }, [1, 1]);
      const mapped = new Map(); for (const { binding, png } of textures) {
        const t = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })), pixels = Buffer.alloc(png.data.length);
        for (let y = 0; y < png.height; y++) png.data.copy(pixels, y * png.width * 4, (png.height - 1 - y) * png.width * 4, (png.height - y) * png.width * 4);
        device.queue.writeTexture({ texture: t }, pixels, { bytesPerRow: png.width * 4 }, [png.width, png.height]); mapped.set(binding, t.createView());
      }
      const layout = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } } : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const sceneGroup = device.createBindGroup({ layout, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
        resource: sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) : mapped.get(binding) ?? dummy.createView() })) });
      const previous = createCharacterPreviousGeometry({ indices: poses[0].indices, vertexCount: poses[0].vertexCount }); previous.update({ positions: poses[0].positions, poseGeneration: 0 });
      const previousBuffer = characterInputMode === 'direct' ? buffer(previous.data, storage) : null;
      const policyBuffer = characterInputMode === 'direct' ? buffer(16, uniformUsage) : null;
      if (characterInputMode === 'managed') { characterInputs = createWebGPUOpticalCharacterInputs({ device }); await characterInputs.prepare({ enabled: true }); }
      const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass'))), params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
      graph = createWebGPUOpticalCameraGraph({ device, h, params, features: { reflections: true, glossy: true }, sceneLayout: layout, width: W, height: H, inspect: true, bindingCache: bindingCache === 'on', sparseSamples: sampling !== 'dense', saveSource: (id, code) => save(`${id}.wgsl`, code) });
      const fallback = sampling !== 'dense' ? own(device.createTexture({ size: [W, H], format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })) : null;
      if (fallback) device.queue.writeTexture({ texture: fallback }, Float32Array.from({ length: N * 4 }, (_, i) => [2, 4, 8, 13][i % 4]), { bytesPerRow: W * 16 }, [W, H]);
      assert.equal(await graph.prepare(), false); assert.equal(graph.getStatus().retainedBytes, 0); assert.equal(await graph.prepare({ enabled: true }), true);
      const before = graph.getStatus(), query = timestamp ? own(device.createQuerySet({ type: 'timestamp', count: 148 })) : null;
      const queryBuffer = query ? buffer(74 * 256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC) : null;
      const readQuery = query ? buffer(74 * 256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ) : null;
      const captured = [], staticSamples = [], reference = new Float64Array(N * 3), images = [], records = [];
      let prevPose = 0, prevCamera = camera(), prevShift = 0, staticGuide, maxMeanError = 0;
      for (let f = 0; f < 74; f++) {
        const poseId = f >= 64 && f < 66 ? 1 : 0, shift = poseId ? .2 : 0;
        const currentCamera = f < 68 ? camera() : f < 70 ? camera([.03, 0, 0]) : camera([.06, 0, 0], true); if (f >= 72) currentCamera.focusDistance = 3;
        const bytes = Buffer.from(nominal), write = (at, values) => values.forEach((v, i) => bytes.writeFloatLE(v, at + i * 4));
        write(0, [W, H, 0, 0]); write(16, [...currentCamera.position, 60]); bytes.writeFloatLE(currentCamera.apertureDiameter, 40); bytes.writeFloatLE(currentCamera.focusDistance, 44);
        write(64, [0, 1, 1, 3]); write(288, [...currentCamera.forward, 0]); write(304, [...currentCamera.right, 0]); write(320, [...currentCamera.up, 1]);
        bytes.writeFloatLE(-poses[poseId].packet.nodeCount, 392); bytes.writeFloatLE(poses[poseId].packet.triangleOffset, 396);
        write(432, [...prevCamera.position, 60]); write(448, [...prevCamera.forward, 1]); write(464, [...prevCamera.right, -1]); write(480, [...prevCamera.up, 0]);
        device.queue.writeBuffer(sceneBuffers.get(0), 0, bytes); if (poseId !== prevPose) device.queue.writeBuffer(sceneBuffers.get(7), 0, poses[poseId].packet.data);
        spheres.writeFloatLE(baseSphereX + shift, 0); spheres.writeFloatLE(baseSphereX + prevShift, 48); device.queue.writeBuffer(sceneBuffers.get(1), 0, spheres);
        previous.update({ positions: poses[prevPose].positions, poseGeneration: f });
        if (characterInputMode === 'direct') {
          device.queue.writeBuffer(previousBuffer, 0, previous.data.buffer, 0, previous.uploadBytes);
          device.queue.writeBuffer(policyBuffer, 0, packOpticalMotionFrame({ currentGeneration: f + 1, previousGeneration: f, topologyId: previous.topologyId, enabled: true, staticWorld: true, spheres: true }));
        }
        const dynamicBounds = []; if (poseId !== prevPose) dynamicBounds.push({ current: bounds(poses[poseId].positions), previous: bounds(poses[prevPose].positions) });
        if (shift !== prevShift) { const radius = spheres.readFloatLE(12), y = spheres.readFloatLE(4), z = spheres.readFloatLE(8); dynamicBounds.push({ current: { min: [baseSphereX + shift - radius, y - radius, z - radius], max: [baseSphereX + shift + radius, y + radius, z + radius] }, previous: { min: [baseSphereX + prevShift - radius, y - radius, z - radius], max: [baseSphereX + prevShift + radius, y + radius, z + radius] } }); }
        const reactivePlan = planOpticalReactiveSupport({ camera: currentCamera, previousCamera: prevCamera, maxDilationRadius: graph.reactiveDilationLimit, historyAvailable: f > 0, sceneClearanceLowerBound: .5, dynamicBounds,
          lights: [{ min: [-1, 2, -.5], max: [-1, 2, -.5] }], receiverPlanes: [{ normal: [0, 1, 0], constant: .55 }], planesComplete: true,
          features: { reflections: true, indirect: false, transmission: false, participatingMedia: false } });
        device.pushErrorScope('validation'); const e = device.createCommandEncoder();
        const inputTicket = characterInputs?.stage({ encoder: e, pose: { generation: f + 1, previousGeneration: f, previousValid: true, previousGeometry: previous }, staticWorld: true, spheres: true });
        if (query) { const p = e.beginComputePass({ timestampWrites: { querySet: query, beginningOfPassWriteIndex: f * 2 } }); p.end(); }
        const ticket = graph.encode({ encoder: e, sceneGroup, frame: { generation: f + 1, viewId: 'camera', sceneEpoch: 1, opticsEpoch: f >= 72 ? 2 : 1, transportEpoch: 1, originEpoch: 1 },
          sequence: { sampleIndex: f % 64, count: 64, seed: 0 }, guidePolicyBuffer: inputTicket?.guidePolicyBuffer ?? policyBuffer, previousGeometryBuffer: inputTicket?.previousGeometryBuffer ?? previousBuffer, reactivePlan,
          ...(fallback ? { fallback, physicalDemand: new Uint32Array(graph.plan.tileMaskWords).fill(sampling === 'all' ? 1 : 0) } : {}) });
        if (query) { const p = e.beginComputePass({ timestampWrites: { querySet: query, endOfPassWriteIndex: f * 2 + 1 } }); p.end(); e.resolveQuerySet(query, f * 2, 2, queryBuffer, f * 256); e.copyBufferToBuffer(queryBuffer, f * 256, readQuery, f * 256, 16); }
        const snapshot = f === 0 || f >= 64 || [3, 15, 31, 63].includes(f), specs = [['sample', ticket.inspection.sample, 8], ...(snapshot ? [['guide', ticket.inspection.guide, 16], ['normal', ticket.inspection.normal, 8], ['motion', ticket.inspection.motion, 8], ['mask', ticket.inspection.reactive, 4], ['mean', ticket.inspection.mean, 16], ['display', ticket.output, 8]] : [])];
        const reads = specs.map(([id, t, bpp]) => { const row = Math.ceil(W * bpp / 256) * 256, b = buffer(row * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ); e.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [W, H]); return { id, b, row, bpp }; });
        device.queue.submit([e.finish()]); await Promise.all([ticket.afterSubmit(device.popErrorScope()), inputTicket?.afterSubmit(e)]); const raw = {};
        for (const { id, b, row, bpp } of reads) { await b.mapAsync(GPUMapMode.READ); try { const data = new Uint8Array(b.getMappedRange()); raw[id] = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(data.subarray(y * row, y * row + W * bpp)))); } finally { b.unmap(); } if (snapshot) await save(`frame${f + 1}-${id}.bin`, raw[id]); }
        for (let i = 0; i < N * 4; i++) assert.ok(Number.isFinite(decodeHalf(raw.sample.readUInt16LE(i * 2))), 'Fresh physical HDR must be finite');
        if (baseline) {
          if (sampling !== 'empty') assert.equal(sha(raw.sample), baseline.records[f].sampleSha256, 'Fresh transport must remain unchanged');
          if (snapshot) for (const [id, bytes] of Object.entries(raw))
            if (sampling !== 'empty' || ['guide', 'normal', 'motion', 'mask'].includes(id)) await compare(`frame${f + 1}-${id}.bin`, bytes);
        }
        if (sampling === 'empty' && snapshot) for (let i = 0; i < N; i++) {
          for (let c = 0; c < 4; c++) {
            assert.equal(raw.mean.readFloatLE(i * 16 + c * 4), 0, 'Fallback must never enter physical history');
            assert.equal(decodeHalf(raw.display.readUInt16LE(i * 8 + c * 2)), [2, 4, 8, 13][c]);
          }
        }
        if (f < 64) staticSamples.push(raw.sample);
        let maskPixels = null, maxMotion = null, minimumCount = null;
        if (snapshot) {
          maskPixels = 0; maxMotion = 0; minimumCount = Infinity;
          for (let i = 0; i < N; i++) { maskPixels += raw.mask[i * 4] > 0; maxMotion = Math.max(maxMotion, Math.hypot(decodeHalf(raw.motion.readUInt16LE(i * 8)), decodeHalf(raw.motion.readUInt16LE(i * 8 + 2)))); minimumCount = Math.min(minimumCount, raw.mean.readFloatLE(i * 16 + 12));
            for (let c = 0; c < 4; c++) assert.ok(Number.isFinite(raw.mean.readFloatLE(i * 16 + c * 4))); }
          if (f === 0) { staticGuide = raw.guide; captured.push(sha(raw.guide)); }
          if (f < 64) { assert.deepEqual(raw.guide, staticGuide); assert.equal(maxMotion, 0); if (f) { assert.equal(maskPixels, 0); assert.ok(Math.abs(minimumCount - (sampling === 'empty' ? 0 : f)) < .0001); } }
          images.push({ frame: f + 1, bytes: raw.display });
        }
        if (f >= 1 && f < 64) for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) reference[i * 3 + c] += decodeHalf(raw.sample.readUInt16LE(i * 8 + c * 2)) / 63;
        if (f === 63) {
          await save('static-reference-f64.bin', reference);
          for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) maxMeanError = Math.max(maxMeanError, Math.abs(raw.mean.readFloatLE(i * 16 + c * 4) - reference[i * 3 + c]));
        }
        if (f >= 64) { await save(`frame${f + 1}-uniform.bin`, bytes); await save(`frame${f + 1}-spheres.bin`, spheres); }
        records.push({ frame: f + 1, poseId, camera: currentCamera, global: reactivePlan.global, maskPixels, maxMotion, minimumCount, sampleSha256: sha(raw.sample) });
        prevPose = poseId; prevCamera = currentCamera; prevShift = shift;
      }
      await save('static-samples.bin', Buffer.concat(staticSamples));
      if (query) { await readQuery.mapAsync(GPUMapMode.READ); try { await save('timestamps.bin', Buffer.from(new Uint8Array(readQuery.getMappedRange()))); } finally { readQuery.unmap(); } }
      const preview = new PNG({ width: W * 3, height: H * 2 });
      for (const [slot, frame] of [4, 16, 64, 65, 69, 73].entries()) { const data = images.find(i => i.frame === frame).bytes; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = y * W + x, q = ((Math.floor(slot / 3) * H + y) * W * 3 + slot % 3 * W + x) * 4; for (let c = 0; c < 3; c++) { const v = Math.max(0, decodeHalf(data.readUInt16LE(p * 8 + c * 2))); preview.data[q + c] = Math.round(255 * (v / (1 + v)) ** (1 / 2.2)); } preview.data[q + 3] = 255; } } await save('preview.png', PNG.sync.write(preview));
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []); const beforeDispose = graph.getStatus(), characterInputsBefore = characterInputs?.getStatus() ?? null;
      await graph.dispose(); await characterInputs?.dispose();
      return { executionPassed: true, size: [W, H], frames: 74, sampling, characterInputMode, characterInputsBefore, characterInputsAfter: characterInputs?.getStatus() ?? null,
        sourceAsset: poses[0].sourceAsset, characterTriangles: 94800, freshTransport: sampling !== 'empty', retainedHdrInputs: false,
        records, maxMeanError, before, beforeDispose, afterDispose: graph.getStatus(), timestamp, errors,
        baselineComparison: baseline ? { byteExactReadbacks: comparedReadbacks, sampleFrames: sampling === 'empty' ? 0 : 74, baselineArchive: baselineArchive.split(/[\\/]/).at(-1), savedBytes: baseline.before.budgetBytes - before.budgetBytes } : null,
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Fresh Direct/Specular/Glossy physical sample, central full-mesh guide, transport support and temporal owner in one graph with real pose/sphere/camera/optics changes. Controlled dry point-lit scene, not ordinary game/line/world/water/indirect/native GPU or game FPS.' };
    } catch (e) { failure = e; throw e; }
    finally { const cleanup = []; if (graph) try { await graph.dispose(); } catch (e) { cleanup.push(e); } if (characterInputs) try { await characterInputs.dispose(); } catch (e) { cleanup.push(e); } for (const r of owned) try { r.destroy(); } catch (e) { cleanup.push(e); } closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Live graph destruction deadline')), 2000); })]); } catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Live graph cleanup'); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ ...report, records: report.records.filter(r => r.maskPixels !== null) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).catch(e => { console.error(e); process.exitCode = 1; });
