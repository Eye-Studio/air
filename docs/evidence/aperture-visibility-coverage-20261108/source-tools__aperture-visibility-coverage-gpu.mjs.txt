import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { createOpticalLabMotionHost } from './helpers/optical-lab-motion-host.mjs';
import { loadOpticalLabMotionFrames } from './helpers/optical-lab-motion-frames.mjs';
import { createTiledAperturePrimary } from '../shaders/webgpu/aperture-primary-tile.mjs';
import { createApertureVisibilityCoverageWGSL } from '../shaders/webgpu/aperture-visibility-coverage.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 512, H = 320, N = W * H, SAMPLES = 64;
const sha = b => createHash('sha256').update(b).digest('hex');

/** Correlated primary coverage only. No source-radiance reuse or DOF color
 * acceptance follows from a correct foreground visibility distribution. */
export async function run([dawn, output]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, raw, compress = false) => {
    raw = Buffer.from(raw.buffer ?? raw, raw.byteOffset ?? 0, raw.byteLength ?? raw.length);
    const stored = compress ? gzipSync(raw, { level: 1 }) : raw;
    const file = name + (compress ? '.gz' : '');
    await writeFile(join(output, file), stored, { flag: 'wx' });
    pins[name] = { file, bytes: raw.length, sha256: sha(raw), storedBytes: stored.length, storedSha256: sha(stored) };
  };
  for (const path of ['tools/aperture-visibility-coverage-gpu.mjs', 'shaders/webgpu/aperture-visibility-coverage.mjs',
    'shaders/webgpu/aperture-primary-tile.mjs', 'shaders/webgpu/aperture-pixel-transport.mjs',
    'shaders/webgpu/aperture-lens-state.mjs', 'shaders/webgpu/character-bvh-visibility.mjs',
    'tools/helpers/optical-lab-motion-host.mjs', 'tools/helpers/optical-lab-motion-frames.mjs',
    'engine/render/aperture-pixel-samples.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const fixture = await loadOpticalLabMotionFrames(), api = await import(pathToFileURL(dawn).href);
  Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const errors = [], resources = [], own = r => (resources.push(r), r);
    let host, ticket, submitted = false, closing = false, scoped = false, failure;
    const listener = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', listener);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (value, usage) => { const r = own(device.createBuffer({ size: typeof value === 'number' ? value : value.byteLength, usage }));
      if (typeof value !== 'number') device.queue.writeBuffer(r, 0, value); return r; };
    const ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const readback = size => buffer(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const map = async b => { await b.mapAsync(GPUMapMode.READ); try { return Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); } };
    try {
      device.pushErrorScope('validation'); scoped = true;
      host = await createOpticalLabMotionHost({ device, save: async () => {}, indices: fixture.indices, vertexCount: 65691 });
      const sampledSource = createTiledAperturePrimary({ h: host.h, params: host.params });
      const quantizer = host.h.builder.functionRange(sampledSource, 'apertureQuantizedStateLens').text;
      const centerSource = sampledSource.replace(quantizer, 'fn apertureQuantizedStateLens(lens: vec2f) -> vec2f { return vec2f(0.0); }');
      const coverageSource = createApertureVisibilityCoverageWGSL();
      for (const [name, code] of Object.entries({ sampled: sampledSource, center: centerSource, coverage: coverageSource }))
        await save(name + '.wgsl', Buffer.from(code));
      const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture), counts = [texture('rgba32float'), texture('rgba32float')];
      const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: demand }, new Uint32Array(N / 64).fill(1), { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
      const layout = entries => device.createBindGroupLayout({ entries });
      const group = (l, entries) => device.createBindGroup({ layout: l, entries });
      const p1 = layout(primary.map((t, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: t.format } })));
      const p2 = layout([{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }]);
      const p3 = layout([{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }]);
      const c0 = layout([{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        ...[1, 2, 3].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: binding === 1 ? 'float' : 'unfilterable-float' } })),
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba32float' } }]);
      const compile = async (code, entryPoint, layouts) => {
        const module = device.createShaderModule({ code });
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error').map(m => m.message), []);
        return device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint } });
      };
      const sampledPipeline = await compile(sampledSource, 'apertureVisibilityMain', [host.sceneLayout, p1, p2, p3]);
      const centerPipeline = await compile(centerSource, 'apertureVisibilityMain', [host.sceneLayout, p1, p2, p3]);
      const coveragePipeline = await compile(coverageSource, 'apertureVisibilityCoverageMain', [c0]);
      const primaryGroup = group(p1, primary.map((t, binding) => ({ binding, resource: t.createView() })));
      const tileGroup = group(p3, [{ binding: 0, resource: { buffer: buffer(new Uint32Array([0, 0, W, H]), ub) } }]);
      const sampleGroups = Array.from({ length: SAMPLES }, (_, sampleIndex) => group(p2, [
        { binding: 0, resource: { buffer: buffer(packAperturePixelFrame({ sampleIndex, count: SAMPLES, seed: 0, enabled: true }), ub) } },
        { binding: 1, resource: demand.createView() }]));
      const coverageGroup = (reset, expected, previous, next) => group(c0, [
        { binding: 0, resource: { buffer: buffer(new Uint32Array([W, H, reset ? 1 : 0, expected]), ub) } },
        { binding: 1, resource: primary[2].createView() }, { binding: 2, resource: primary[0].createView() },
        { binding: 3, resource: counts[previous].createView() }, { binding: 4, resource: counts[next].createView() }]);
      const coverageGroups = Array.from({ length: SAMPLES }, (_, i) => coverageGroup(i === 0, SAMPLES, 1 - i % 2, i % 2));
      const centerGroup = coverageGroup(true, 1, 0, 1), invalidGroup = coverageGroup(false, SAMPLES, 1, 0);
      const reads = Array.from({ length: SAMPLES }, () => readback(N * 32));
      const countsRead = readback(N * 16), controlRead = readback(N * 16);
      const queries = own(device.createQuerySet({ type: 'timestamp', count: SAMPLES * 2 }));
      const queryResolve = buffer(SAMPLES * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC), queryRead = readback(SAMPLES * 16);
      const authored = fixture.frames[63], uniform = Buffer.from(authored.uniform), pitch = 20 * Math.PI / 180;
      for (const [word, values] of [[72, [0, -Math.sin(pitch), Math.cos(pitch)]], [80, [0, Math.cos(pitch), Math.sin(pitch)]]])
        values.forEach((v, i) => uniform.writeFloatLE(v, (word + i) * 4));
      const frame = { ...authored, uniform };
      const encoder = device.createCommandEncoder(); ticket = host.encodeFrame({ encoder, frame });
      const drawPrimary = (e, pipeline, sampleGroup, index) => {
        const pass = e.beginComputePass(index === undefined ? {} : { timestampWrites: { querySet: queries, beginningOfPassWriteIndex: index * 2 } });
        pass.setPipeline(pipeline); [ticket.sceneGroup, primaryGroup, sampleGroup, tileGroup].forEach((g, i) => pass.setBindGroup(i, g));
        pass.dispatchWorkgroups(W / 8, H / 8); pass.end();
      };
      const drawCoverage = (e, selectedGroup, index) => {
        const pass = e.beginComputePass(index === undefined ? {} : { timestampWrites: { querySet: queries, endOfPassWriteIndex: index * 2 + 1 } });
        pass.setPipeline(coveragePipeline); pass.setBindGroup(0, selectedGroup); pass.dispatchWorkgroups(W / 8, H / 8); pass.end();
      };
      for (let i = 0; i < SAMPLES; i++) {
        drawPrimary(encoder, sampledPipeline, sampleGroups[i], i); drawCoverage(encoder, coverageGroups[i], i);
        for (const [t, offset, stride] of [[primary[0], 0, 16], [primary[2], N * 16, 8], [primary[3], N * 24, 8]])
          encoder.copyTextureToBuffer({ texture: t }, { buffer: reads[i], offset, bytesPerRow: W * stride }, [W, H]);
      }
      encoder.copyTextureToBuffer({ texture: counts[1] }, { buffer: countsRead, bytesPerRow: W * 16 }, [W, H]);
      encoder.resolveQuerySet(queries, 0, SAMPLES * 2, queryResolve, 0); encoder.copyBufferToBuffer(queryResolve, 0, queryRead, 0, SAMPLES * 16);
      // Completed history must reject a 65th sample, not silently clamp/overwrite.
      drawCoverage(encoder, invalidGroup);
      encoder.copyTextureToBuffer({ texture: counts[0] }, { buffer: controlRead, bytesPerRow: W * 16 }, [W, H]);
      device.queue.submit([encoder.finish()]); submitted = true; await ticket.afterSubmit();
      const actual = await map(countsRead), rejected = await map(controlRead), times = await map(queryRead), expected = new Uint32Array(N * 4);
      for (let i = 0; i < N * 4; i++) assert.equal(rejected.readFloatLE(i * 4), -1);
      await save('overflow-control.bin', rejected, true); await save('counts.bin', actual, true); await save('times.bin', times);
      let minimum = Infinity, maximum = 0;
      for (let s = 0; s < SAMPLES; s++) {
        const raw = await map(reads[s]), flagsOnly = Buffer.alloc(N * 2), probes = Buffer.alloc(N / 64 * 10);
        for (let p = 0; p < N; p++) {
          const flagBits = raw.readUInt16LE(N * 16 + p * 8 + 4), flags = decodeHalf(flagBits), depth = raw.readFloatLE(p * 16 + 12);
          const valid = Number.isFinite(flags) && flags >= 0 && flags <= 65504 && Number.isFinite(depth) && depth > 0;
          const kind = valid ? ((Math.floor(flags + .01) & 2) !== 0 ? 0 : 1) : 2;
          expected[p * 4 + kind]++; expected[p * 4 + 3]++;
          flagsOnly.writeUInt16LE(flagBits, p * 2);
          const x = p % W, y = Math.floor(p / W);
          if (x % 8 === 4 && y % 8 === 4) {
            const at = (Math.floor(y / 8) * (W / 8) + Math.floor(x / 8)) * 10;
            probes.writeUInt16LE(flagBits, at); raw.copy(probes, at + 2, p * 16 + 12, p * 16 + 16);
            raw.copy(probes, at + 6, N * 24 + p * 8 + 4, N * 24 + p * 8 + 8);
          }
        }
        await save(`sample${s}-flags.bin`, flagsOnly, true); await save(`sample${s}-probes.bin`, probes, true);
        const ms = Number(times.readBigUInt64LE(s * 16 + 8) - times.readBigUInt64LE(s * 16)) / 1e6;
        assert.ok(ms > 0 && ms < 120000); minimum = Math.min(minimum, ms); maximum = Math.max(maximum, ms);
      }
      let mixedPixels = 0, characterSamples = 0, invalidSamples = 0;
      const png = new PNG({ width: W, height: H });
      for (let p = 0; p < N; p++) {
        for (let c = 0; c < 4; c++) assert.equal(actual.readFloatLE((p * 4 + c) * 4), expected[p * 4 + c]);
        assert.equal(expected[p * 4] + expected[p * 4 + 1] + expected[p * 4 + 2], SAMPLES);
        const count = expected[p * 4]; mixedPixels += count > 0 && count < SAMPLES;
        characterSamples += count; invalidSamples += expected[p * 4 + 2];
        png.data.fill(Math.round(count * 255 / SAMPLES), p * 4, p * 4 + 3); png.data[p * 4 + 3] = 255;
      }
      assert.ok(mixedPixels > 0 && characterSamples > 0); assert.equal(invalidSamples, 0);
      await save('coverage.png', PNG.sync.write(png)); await save('uniform.bin', uniform);
      // Zero-lens visibility is exact classification, independent of poisoned history.
      let e = device.createCommandEncoder(); drawPrimary(e, centerPipeline, sampleGroups[0]); drawCoverage(e, centerGroup);
      e.copyTextureToBuffer({ texture: counts[1] }, { buffer: controlRead, bytesPerRow: W * 16 }, [W, H]);
      e.copyTextureToBuffer({ texture: primary[2] }, { buffer: reads[0], bytesPerRow: W * 8 }, [W, H]);
      device.queue.submit([e.finish()]); const centerCounts = await map(controlRead), centerMaterial = await map(reads[0]);
      for (let p = 0; p < N; p++) {
        const character = (Math.floor(decodeHalf(centerMaterial.readUInt16LE(p * 8 + 4)) + .01) & 2) !== 0;
        assert.equal(centerCounts.readFloatLE(p * 16), character ? 1 : 0);
        assert.equal(centerCounts.readFloatLE(p * 16 + 4), character ? 0 : 1);
        assert.equal(centerCounts.readFloatLE(p * 16 + 8), 0); assert.equal(centerCounts.readFloatLE(p * 16 + 12), 1);
      }
      await save('center-counts.bin', centerCounts, true); await save('center-material.bin', centerMaterial.subarray(0, N * 8), true);
      const validation = await device.popErrorScope(); scoped = false; assert.equal(validation, null, validation?.message); assert.deepEqual(errors, []);
      await host.dispose();
      return { executionPassed: true, width: W, height: H, samples: SAMPLES, frame: 64, cameraCase: 'downward-shadow-witness',
        mixedPixels, characterSamples, invalidSamples, millisecondsRange: [minimum, maximum], errors,
        retainedGeometry: 'All material flags; depth and stored lens only at grid x=4+8k,y=4+8k. Full primary depths validated live, not fully archived.',
        adapter: Object.fromEntries(['vendor', 'architecture', 'device', 'description'].map(k => [k, adapter.info[k]])),
        hostAfter: host.getStatus(), ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
        scope: 'Physical primary aperture coverage reference, not a finished DOF color compositor, cache, frame budget or native/browser activation.' };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = [];
      if (ticket && !submitted) try { ticket.discard(); } catch (e) { cleanup.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      try { await host?.dispose(); } catch (e) { cleanup.push(e); }
      if (scoped) try { await device.popErrorScope(); } catch (e) { cleanup.push(e); }
      resources.reverse().forEach(r => { try { r.destroy(); } catch (e) { cleanup.push(e); } });
      closing = true; device.destroy(); device.removeEventListener('uncapturederror', listener);
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Coverage cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' }); return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
