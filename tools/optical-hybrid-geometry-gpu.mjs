import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadOpticalLabMotionFrames } from './helpers/optical-lab-motion-frames.mjs';
import { createOpticalLabMotionHost } from './helpers/optical-lab-motion-host.mjs';
import { createOpticalEvidenceReader } from './helpers/optical-evidence-reader.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';
import { planOpticalGeometryDemand, planOpticalGeometryTransition } from '../engine/render/optical-geometry-demand.mjs';
import { createOpticalHybridCompositeWGSL } from '../shaders/webgpu/optical-hybrid-composite.mjs';
import { snapshotOpticalPhysicalDemand } from '../engine/render/optical-physical-demand.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { packApertureIntegrationFrame } from '../engine/render/aperture-integration-frame.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 512, H = 320, N = W * H, S = 64;
const hash = b => createHash('sha256').update(b).digest('hex');

/** Frozen actual-scene hybrid candidate, not motion/history/FPS acceptance. */
export async function run([dawn, output, cameraCase = 'authored']) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output) && ['authored', 'downward'].includes(cameraCase)); await mkdir(output);
  const pins = {}, save = async (name, value, compressed = false) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    const stored = compressed ? gzipSync(b, { level: 1 }) : b, file = name + (compressed ? '.gz' : '');
    await writeFile(join(output, file), stored, { flag: 'wx' });
    pins[name] = { file, compressed, bytes: b.length, sha256: hash(b), storedBytes: stored.length, storedSha256: hash(stored) };
  };
  for (const p of ['tools/optical-hybrid-geometry-gpu.mjs', 'engine/render/optical-geometry-demand.mjs',
    'rhi/webgpu-aperture-transport.mjs', 'rhi/webgpu-dof-owner.mjs', 'tools/helpers/optical-lab-motion-host.mjs',
    'tools/helpers/optical-lab-motion-frames.mjs', 'shaders/webgpu/ray-aperture-integration.js',
    'shaders/webgpu/optical-hybrid-composite.mjs'])
    await save('source-' + p.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + p, import.meta.url)));
  const referenceArchive = await createOpticalEvidenceReader(new URL(`../docs/evidence/dof-radiance-reuse-rejected-20261108/${cameraCase}/`, import.meta.url));
  const referenceMean = await referenceArchive.readArtifact('mean-reference.bin');
  const fixture = await loadOpticalLabMotionFrames(), authored = fixture.frames[cameraCase === 'authored' ? 15 : 63];
  const uniform = Buffer.from(authored.uniform), pitch = 20 * Math.PI / 180;
  if (cameraCase === 'downward') for (const [word, values] of [[72, [0, -Math.sin(pitch), Math.cos(pitch)]], [80, [0, Math.cos(pitch), Math.sin(pitch)]]])
    values.forEach((v, i) => uniform.writeFloatLE(v, (word + i) * 4));
  assert.deepEqual(uniform, await referenceArchive.readArtifact('uniform.bin'));
  const f = w => uniform.readFloatLE(w * 4), v = w => [f(w), f(w + 1), f(w + 2)];
  const bvh = authored.buildBvh();
  const bounds = [{ min: Array.from(bvh.subarray(0, 3)), max: Array.from(bvh.subarray(4, 7)) }];
  const sceneArchive = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
  const spheres = await sceneArchive.readArtifact('executed-binding1.bin');
  assert.ok(Number.isInteger(f(27)) && f(27) >= 0 && f(27) <= 32);
  for (let i = 0; i < f(27); i++) {
    const center = [0, 1, 2].map(c => spheres.readFloatLE(i * 64 + c * 4)), radius = spheres.readFloatLE(i * 64 + 12);
    assert.ok(radius > 0 && [...center, radius].every(Number.isFinite));
    bounds.push({ min: center.map(x => x - radius), max: center.map(x => x + radius) });
  }
  const camera = { width: W, height: H, position: v(4), forward: v(72), right: v(76), up: v(80),
    fov: f(7), apertureDiameter: f(10), focusDistance: f(11), ySign: -1 };
  const planningStarted = performance.now();
  const core = planOpticalGeometryDemand({ camera, bounds });
  const transition = planOpticalGeometryTransition({ plan: core, transitionPixels: 16 });
  const planningMs = performance.now() - planningStarted;
  const selection = { ...core, words: transition.words };
  assert.equal(selection.global, false); assert.ok(selection.words.some(x => x) && selection.words.some(x => !x));
  await save('selection.json', JSON.stringify({ ...selection, words: undefined, camera, bounds }, null, 2));
  await save('demand.bin', selection.words); await save('uniform.bin', uniform);
  await save('core-demand.bin', core.words); await save('weights.bin', transition.weights, true);
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const ownResources = [], own = x => (ownResources.push(x), x), errors = [];
    let host, transport, dof, ticket, submitted = false, scoped = false, closing = false, dofFrame = false, failure;
    const onError = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const buffer = (x, usage) => { const b = own(device.createBuffer({ size: typeof x === 'number' ? x : x.byteLength, usage }));
      if (typeof x !== 'number') device.queue.writeBuffer(b, 0, x); return b; };
    const readback = n => buffer(n, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    const map = async b => { await b.mapAsync(GPUMapMode.READ); try { return Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); } };
    const texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const group = (layout, resources) => device.createBindGroup({ layout, entries: resources.map((resource, binding) => ({ binding, resource })) });
    const compile = async (name, code, entryPoint, layout) => {
      await save(name + '.wgsl', code); const module = device.createShaderModule({ code });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error').map(m => m.message), []);
      return device.createComputePipelineAsync({ layout, compute: { module, entryPoint } });
    };
    try {
      device.pushErrorScope('validation'); scoped = true;
      host = await createOpticalLabMotionHost({ device, save: async () => {}, indices: fixture.indices, vertexCount: 65691 });
      const { h, params } = host, ray = h.ray;
      const fallback = texture('rgba16float'), resolved = texture('rgba16float'), hybrid = texture('rgba16float'), means = [texture('rgba32float'), texture('rgba32float')];
      const weightsTexture = own(device.createTexture({ size: transition.weightSize, format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: weightsTexture }, transition.weights, { bytesPerRow: transition.weightSize[0] * 4 }, transition.weightSize);
      const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture);
      const colors = Object.fromEntries(['lit', 'scratch', 'temp'].map(k => [k, texture('rgba16float')]));
      const mask = words => { const t = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        device.queue.writeTexture({ texture: t }, words, { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]); return t; };
      const demand = mask(selection.words), dense = mask(new Uint32Array(N / 64).fill(1));
      const fullTile = buffer(new Uint32Array([0, 0, W, H]), ub), tiles = [];
      for (let y = 0; y < H; y += 128) for (let x = 0; x < W; x += 128) {
        const tile = [x, y, Math.min(128, W - x), Math.min(128, H - y)]; tiles.push({ tile, tileBuffer: buffer(new Uint32Array(tile), ub) });
      }
      const work = snapshotOpticalPhysicalDemand({ width: W, height: H, words: selection.words, tiles: tiles.map(t => t.tile) });
      const selectedTiles = work.indices.map(i => tiles[i]);
      const packets = Array.from({ length: S }, (_, sampleIndex) => buffer(packAperturePixelFrame({ sampleIndex, count: S, seed: 0, enabled: true }), ub));
      const integrations = Array.from({ length: S }, (_, sampleIndex) => buffer(packApertureIntegrationFrame({ sourceSize: [W, H], targetSize: [W, H],
        inputRect: [0, 0, W, H], outputRect: [0, 0, W, H], sampleIndex, sampleCount: S, enabled: true }), ub));
      transport = createWebGPUApertureTransport({ device, h, params, sceneLayout: host.sceneLayout, capacity: [128, 128], bindingCache: true,
        features: { reflections: true, glossy: true } }); await transport.prepare({ enabled: true });
      const factories = { prefilter: ray.createRayDofCoherentPrefilterWGSL, reduce: ray.createRayDofCoherentReduceWGSL,
        gather: ray.createRayDofSplitGatherWGSL, coarseGather: ray.createRayDofSplitCoarseGatherWGSL,
        reconstruct: ray.createRayDofSplitReconstructWGSL, composite: ray.createRayDofCompositeWGSL };
      dof = createWebGPUDofOwner({ device, coherent: true, split: true, shaderFactories: factories }); await dof.prepare({ enabled: true });
      const makeIntegrationLayout = format => device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format } }] });
      const al = makeIntegrationLayout('rgba32float'), rl = makeIntegrationLayout('rgba16float');
      const accumulate = await compile('accumulate', ray.createRayApertureAccumulateWGSL(), 'apertureAccumulateMain', device.createPipelineLayout({ bindGroupLayouts: [al] }));
      const resolve = await compile('resolve', ray.createRayApertureResolveWGSL(), 'apertureResolveMain', device.createPipelineLayout({ bindGroupLayouts: [rl] }));
      const outputKey = transport.getStatus().output;
      const ag = integrations.map((b, i) => group(al, [{ buffer: b }, colors[outputKey].createView(), means[1 - i % 2].createView(), demand.createView(), means[i % 2].createView()]));
      const rg = group(rl, [{ buffer: integrations[S - 1] }, fallback.createView(), means[1].createView(), demand.createView(), resolved.createView()]);
      const blendLayout = device.createBindGroupLayout({ entries: [
        ...[0, 1, 2].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: binding === 2 ? 'unfilterable-float' : 'float' } })),
        { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } }] });
      const blend = await compile('hybrid-composite', createOpticalHybridCompositeWGSL(), 'opticalHybridCompositeMain', device.createPipelineLayout({ bindGroupLayouts: [blendLayout] }));
      const blendGroup = group(blendLayout, [resolved.createView(), fallback.createView(), weightsTexture.createView(), hybrid.createView()]);
      const sampleReads = Array.from({ length: S }, () => readback(N * 8)), meanRead = readback(N * 16), colorRead = readback(N * 8), fallbackRead = readback(N * 8), resolvedRead = readback(N * 8);
      const queries = own(device.createQuerySet({ type: 'timestamp', count: 100 })), qr = buffer(100 * 8, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC), qt = readback(100 * 8);
      let encoder = device.createCommandEncoder(); ticket = host.encodeFrame({ encoder, frame: { ...authored, uniform } });
      dof.beginFrame(); dofFrame = true;
      dof.encodeView({ enabled: true, key: 'mono', encoder, depth: ticket.primary[0], color: ticket.raw, target: fallback,
        inputRect: [0, 0, W, H], mode: 3, apertureDiameter: f(10), focusDistance: f(11), fovScale: Math.tan(f(7) * Math.PI / 360) });
      device.queue.submit([encoder.finish()]); submitted = true; dof.afterSubmit(); dofFrame = false; await ticket.afterSubmit();
      const main = ticket, base = { sceneGroup: main.sceneGroup, primary, colors, primaryOwner: 'ray-aperture', lateRaster: false };
      const shade = (e, index, physical) => {
        const m = physical ? demand : dense, selected = physical ? selectedTiles : tiles;
        const pt = transport.encodePrimary({ ...base, encoder: e, demand: m, sequenceBuffer: packets[index], tileBuffer: fullTile });
        for (const t of selected) transport.encodeSample({ ...base, encoder: e, demand: m, sequenceBuffer: packets[index], ...t, primaryTicket: pt });
      };
      const marker = (e, index, start) => { const p = e.beginComputePass({ timestampWrites: { querySet: queries,
        ...(start ? { beginningOfPassWriteIndex: index } : { endOfPassWriteIndex: index }) } }); p.end(); };
      encoder = device.createCommandEncoder(); let qi = 0;
      // Fixed preparation, not adaptive reheating until a preferred result.
      for (let i = 0; i < 32; i++) shade(encoder, i, false);
      for (const physical of [false, true, false]) for (let i = 0; i < 16; i++) {
        marker(encoder, qi++, true); shade(encoder, i, physical); marker(encoder, qi++, false);
      }
      marker(encoder, qi++, true);
      for (let s = 0; s < S; s++) {
        shade(encoder, s, true);
        const pass = encoder.beginComputePass(); pass.setPipeline(accumulate); pass.setBindGroup(0, ag[s]); pass.dispatchWorkgroups(W / 8, H / 8); pass.end();
        encoder.copyTextureToBuffer({ texture: colors[outputKey] }, { buffer: sampleReads[s], bytesPerRow: W * 8 }, [W, H]);
      }
      marker(encoder, qi++, false);
      const pass = encoder.beginComputePass(); pass.setPipeline(resolve); pass.setBindGroup(0, rg); pass.dispatchWorkgroups(W / 8, H / 8); pass.end();
      const bp = encoder.beginComputePass(); bp.setPipeline(blend); bp.setBindGroup(0, blendGroup); bp.dispatchWorkgroups(W / 8, H / 8); bp.end();
      encoder.copyTextureToBuffer({ texture: means[1] }, { buffer: meanRead, bytesPerRow: W * 16 }, [W, H]);
      encoder.copyTextureToBuffer({ texture: hybrid }, { buffer: colorRead, bytesPerRow: W * 8 }, [W, H]);
      encoder.copyTextureToBuffer({ texture: fallback }, { buffer: fallbackRead, bytesPerRow: W * 8 }, [W, H]);
      encoder.copyTextureToBuffer({ texture: resolved }, { buffer: resolvedRead, bytesPerRow: W * 8 }, [W, H]);
      encoder.resolveQuerySet(queries, 0, qi, qr, 0); encoder.copyBufferToBuffer(qr, 0, qt, 0, qi * 8);
      device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
      const mean = await map(meanRead), result = await map(colorRead), post = await map(fallbackRead), physicalResolved = await map(resolvedRead), times = (await map(qt)).subarray(0, qi * 8);
      const cpu = new Float64Array(N * 3); let exactSampleComponents = 0;
      const chosen = p => selection.words[Math.floor(Math.floor(p / W) / 8) * (W / 8) + Math.floor((p % W) / 8)] === 1;
      for (let s = 0; s < S; s++) {
        const raw = await map(sampleReads[s]);
        for (let p = 0; p < N; p++) if (chosen(p)) for (let c = 0; c < 3; c++) {
          const value = decodeHalf(raw.readUInt16LE(p * 8 + c * 2)); assert.ok(Number.isFinite(value)); cpu[p * 3 + c] += value / S;
        }
        if ([0, 31, 63].includes(s)) {
          const expected = await referenceArchive.readArtifact(`sample${s}-reference.bin`);
          for (let p = 0; p < N; p++) if (chosen(p)) {
            assert.deepEqual(raw.subarray(p * 8, p * 8 + 8), expected.subarray(p * 8, p * 8 + 8)); exactSampleComponents += 4;
          }
          await save(`sample${s}.bin`, raw, true);
        }
      }
      let selectedPixels = 0, maximumMeanError = 0, outsideComponents = 0;
      for (let p = 0; p < N; p++) {
        const selected = chosen(p); selectedPixels += selected;
        assert.equal(mean.readFloatLE(p * 16 + 12), selected ? S : 0);
        assert.equal(result.readUInt16LE(p * 8 + 6), post.readUInt16LE(p * 8 + 6));
        for (let c = 0; c < 3; c++) {
          const value = mean.readFloatLE(p * 16 + c * 4); assert.ok(Number.isFinite(value));
          if (selected) {
            const bound = 2e-5 + 2e-6 * Math.abs(cpu[p * 3 + c]);
            assert.ok(Math.abs(value - cpu[p * 3 + c]) <= bound);
            const expected = referenceMean.readFloatLE(p * 16 + c * 4), error = Math.abs(value - expected);
            assert.ok(error <= bound); maximumMeanError = Math.max(maximumMeanError, error);
          } else { assert.equal(value, 0); }
          const px = ((p % W) + .5) / 8 - .5, py = (Math.floor(p / W) + .5) / 8 - .5, bx = Math.floor(px), by = Math.floor(py), fx = px - bx, fy = py - by;
          let weight = 0;
          for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) weight += transition.weights[Math.max(0, Math.min(H / 8 - 1, by + y)) * (W / 8) + Math.max(0, Math.min(W / 8 - 1, bx + x))]
            * (x ? fx : 1 - fx) * (y ? fy : 1 - fy);
          const a = physicalResolved.readUInt16LE(p * 8 + c * 2), b = post.readUInt16LE(p * 8 + c * 2), out = result.readUInt16LE(p * 8 + c * 2);
          if (weight === 0) { assert.equal(out, b); outsideComponents++; }
          else if (weight === 1) assert.equal(out, a);
          else {
            const expected = decodeHalf(b) * (1 - weight) + decodeHalf(a) * weight;
            assert.ok(Math.abs(decodeHalf(out) - expected) <= 2e-7 + Math.abs(expected) * .001);
          }
        }
      }
      await save('mean.bin', mean, true); await save('hybrid.bin', result, true); await save('resolved.bin', physicalResolved, true); await save('fallback.bin', post, true); await save('times.bin', times);
      const displayCode = `@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var outputImage:texture_storage_2d<rgba8unorm,write>;
${h.builder.functionRange(ray.createRayFinishToneWGSL(), 'displayTransfer').text}
@compute @workgroup_size(8,8) fn displayMain(@builtin(global_invocation_id) g:vec3u){if(any(g.xy>=textureDimensions(outputImage))){return;}textureStore(outputImage,vec2i(g.xy),vec4f(displayTransfer(textureLoad(image,vec2i(g.xy),0).rgb),1.0));}`;
      const dp = await compile('display', displayCode, 'displayMain', 'auto'), displayTexture = texture('rgba8unorm'), displayRead = readback(N * 4);
      for (const [name, source] of [['hybrid', hybrid], ['fallback', fallback]]) {
        const e = device.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(dp); p.setBindGroup(0, group(dp.getBindGroupLayout(0), [source.createView(), displayTexture.createView()]));
        p.dispatchWorkgroups(W / 8, H / 8); p.end(); e.copyTextureToBuffer({ texture: displayTexture }, { buffer: displayRead, bytesPerRow: W * 4 }, [W, H]);
        device.queue.submit([e.finish()]); const png = new PNG({ width: W, height: H }); png.data.set(await map(displayRead)); await save(name + '.png', PNG.sync.write(png));
      }
      const error = await device.popErrorScope(); scoped = false; assert.equal(error, null, error?.message); assert.deepEqual(errors, []);
      await dof.dispose(); await transport.dispose(); await host.dispose();
      const milliseconds = Array.from({ length: 49 }, (_, i) => Number(times.readBigUInt64LE(i * 16 + 8) - times.readBigUInt64LE(i * 16)) / 1e6);
      assert.ok(milliseconds.every(v => v > 0 && v < 120000));
      return { executionPassed: true, width: W, height: H, samples: S, frame: authored.frame, cameraCase, selectedPixels,
        selectedTiles: selection.words.reduce((s, x) => s + x, 0), coreTiles: core.words.reduce((s, x) => s + x, 0), totalTiles: N / 64, selectedContinuationTiles: selectedTiles.length,
        transitionPixels: 16, planningMs, profile: { fixedDensePreparation: 32, cohortSamples: 16, cohortWarmups: 4 },
        listedBounds: bounds.length, exactSampleComponents, outsideComponents, maximumMeanError, milliseconds, errors,
        hostAfter: host.getStatus(), transportAfter: transport.getStatus(), dofAfter: dof.getStatus(),
        ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
        scope: 'Frozen hybrid color: physical lighting within listed character/sphere support, weighted outer transition, coherent postprocess elsewhere. Not whole-scene completeness, motion, native, ordinary frame budget or production activation.' };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = [];
      if (ticket && !submitted) try { ticket.discard(); } catch (e) { cleanup.push(e); }
      if (dofFrame) try { dof.discardFrame(); } catch (e) { cleanup.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      for (const child of [dof, transport, host]) try { await child?.dispose(); } catch (e) { cleanup.push(e); }
      if (scoped) try { await device.popErrorScope(); } catch (e) { cleanup.push(e); }
      ownResources.reverse().forEach(r => { try { r.destroy(); } catch (e) { cleanup.push(e); } });
      closing = true; device.destroy(); device.removeEventListener('uncapturederror', onError);
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Hybrid cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' }); return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
