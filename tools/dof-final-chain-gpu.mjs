import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

const POISON = 0x7e00;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function half(value) {
  assert.ok(Number.isFinite(value) && value >= 0 && value <= 65504);
  let lo = 0, hi = 0x7bff;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (decodeHalf(m) < value) lo = m + 1; else hi = m; }
  if (lo === 0) return 0;
  const a = value - decodeHalf(lo - 1), b = decodeHalf(lo) - value;
  return a < b || (a === b && (lo & 1)) ? lo - 1 : lo;
}

export async function runDofFinalChain([modulePath, output, fixtureMode = 'default', gatherVariant = 'binned']) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output), 'Require absolute Dawn index.js and NEW output directory');
  assert.ok(['default', 'cost', 'paired'].includes(fixtureMode), 'Unknown fixture mode');
  assert.ok(['binned', 'disc', 'area', 'coherent', 'unrolled', 'tiled', 'split'].includes(gatherVariant), 'Unknown DOF gather variant');
  const split = gatherVariant === 'split';
  const coherent = ['coherent', 'unrolled', 'tiled', 'split'].includes(gatherVariant);
  const cost = fixtureMode !== 'default', W = cost ? 960 : 128, H = cost ? 544 : 80, ROW = W * 8;
  assert.ok(fixtureMode !== 'paired' || split, 'Paired workload compares split against coherent');
  assert.equal(ROW % 256, 0);
  await mkdir(output);
  const h = await loadRayTransport('specular'), ray = h.ray;
  const retainedGather = ['unrolled', 'tiled'].includes(gatherVariant)
    ? await readFile(new URL(`../docs/evidence/dof-${gatherVariant}-mixed-20261107/coherent-gather.wgsl`, import.meta.url), 'utf8') : null;
  const build = pass => h.manifest.buildRayPassWGSL(ray, pass, { maxSpheres: 32,
    worldGeometry: true, primaryWater: true, globalRelief: false, cloudTransport: false });
  const sources = { source: build('outputRadiance'), final: build('outputResolved') };
  const factories = { prefilter: coherent ? ray.createRayDofCoherentPrefilterWGSL : ray.createRayDofLayerPrefilterWGSL,
    reduce: coherent ? ray.createRayDofCoherentReduceWGSL : ray.createRayDofReduceWGSL,
    gather: split ? ray.createRayDofSplitGatherWGSL : retainedGather ? () => retainedGather : coherent ? ray.createRayDofCoherentGatherWGSL : gatherVariant === 'area' ? ray.createRayDofAreaGatherWGSL : gatherVariant === 'disc' ? ray.createRayDofDiscGatherWGSL : ray.createRayDofBinnedGatherWGSL, composite: ray.createRayDofCompositeWGSL };
  if (split) {
    factories.coarseGather = ray.createRayDofSplitCoarseGatherWGSL;
    factories.reconstruct = ray.createRayDofSplitReconstructWGSL;
  }
  for (const [id, factory] of Object.entries(factories)) sources[id] = factory();
  for (const [id, code] of Object.entries(sources)) await writeFile(join(output, id + '.wgsl'), code, { flag: 'wx' });
  const uniformStruct = /struct FrameUniforms\s*\{([^}]+)\}/.exec(h.window.EngineWgslModuleSelector.maskStageComments(sources.final))[1];
  const fields = [...uniformStruct.matchAll(/(\w+)\s*:\s*vec4f\s*,/g)].map(m => m[1]);
  assert.equal(uniformStruct.replace(/\w+\s*:\s*vec4f\s*,/g, '').trim(), '');
  const uniformSize = Math.ceil(fields.length * 16 / 256) * 256;
  const evidence = new URL('../docs/evidence/dof-binned-image-20261107/', import.meta.url);
  const retainedColor = await readFile(new URL('input-color.bin', evidence));
  const retainedDepth = await readFile(new URL('input-depth.bin', evidence));
  assert.equal(retainedColor.length, 128 * 80 * 8); assert.equal(retainedDepth.length, 128 * 80 * 16);
  const resample = (bytes, stride) => {
    if (!cost) return bytes;
    const out = Buffer.alloc(W * H * stride);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const source = (Math.floor(y * 80 / H) * 128 + Math.floor(x * 128 / W)) * stride;
      bytes.copy(out, (y * W + x) * stride, source, source + stride);
    }
    return out;
  };
  const inputColor = resample(retainedColor, 8), inputDepth = resample(retainedDepth, 16);
  const originalWords = new Uint16Array(inputColor.buffer, inputColor.byteOffset, inputColor.length / 2);
  const depths = new DataView(inputDepth.buffer, inputDepth.byteOffset, inputDepth.length);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter); assert.equal(adapter.info.isFallbackAdapter, false);
    assert.ok(adapter.limits.maxStorageTexturesPerShaderStage >= 7);
    const timestamps = adapter.features.has('timestamp-query');
    const device = await adapter.requestDevice({ requiredFeatures: timestamps ? ['timestamp-query'] : [],
      requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const owned = [], errors = [], cleanupErrors = [], compileMs = {}, extraOwners = []; let owner, failure, result, closing = false;
    const onError = e => errors.push(String(e.error?.message ?? e.error));
    device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    const save = async (name, bytes) => { await writeFile(join(output, name), bytes, { flag: 'wx' }); return { file: name, bytes: bytes.byteLength, sha256: sha(bytes) }; };
    try {
      const buffer = (size, usage) => { const r = device.createBuffer({ size, usage }); owned.push(r); return r; };
      const texture = format => { const r = device.createTexture({ size: [W, H], format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }); owned.push(r); return r; };
      const pipelines = {};
      for (const id of ['source', 'final']) {
        const started = performance.now();
        const module = device.createShaderModule({ code: sources[id] });
        const info = await module.getCompilationInfo(); assert.ok(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
        pipelines[id] = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: id === 'source' ? 'outputRadianceMain' : 'outputMain' } });
        compileMs[id] = performance.now() - started;
      }
      owner = createWebGPUDofOwner({ device, shaderFactories: factories, coherent, split }); await owner.prepare({ enabled: true });
      const prepared = owner.getStatus();
      const uniforms = buffer(uniformSize, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const waterBuffer = buffer(128, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const spheres = buffer(32 * 64, GPUBufferUsage.STORAGE), boxes = buffer(96, GPUBufferUsage.STORAGE);
      const hit = [texture('rgba32float'), ...[0, 1, 2].map(() => texture('rgba16float'))];
      const raw = texture('rgba16float'), corrected = texture('rgba16float'), blurred = texture('rgba16float');
      const scene = texture('rgba16float'), focus = texture('rgba16float');
      const material = new Uint16Array(W * H * 4), zeros = new Uint16Array(W * H * 4);
      const tags = x => x < W / 4 ? 0 : x < W / 2 ? 18 : x < W * 3 / 4 ? 48 : 80;
      for (let p = 0; p < W * H; p++) { material[p * 4 + 2] = half(tags(p % W)); material[p * 4 + 3] = 0xbc00; }
      const upload = (t, bytes, stride = 8) => device.queue.writeTexture({ texture: t }, bytes, { bytesPerRow: W * stride }, [W, H]);
      upload(hit[0], inputDepth, 16); upload(hit[1], zeros); upload(hit[2], material); upload(hit[3], zeros); upload(raw, inputColor);
      const inputPins = [await save('input-color.bin', inputColor), await save('input-depth.bin', inputDepth), await save('input-material.bin', material)];
      const group = (pipeline, index, items) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries: items.map(([binding, r]) => ({ binding,
        resource: typeof r.createView === 'function' ? r.createView() : { buffer: r } })) });
      const sourceGroups = [group(pipelines.source, 0, [[0, uniforms], [17, waterBuffer]]),
        group(pipelines.source, 1, [[0, hit[0]], [2, hit[2]], [5, raw], [6, corrected]])];
      const finalGroups = [group(pipelines.final, 0, [[0, uniforms], [1, spheres], [6, boxes]]),
        group(pipelines.final, 1, [[0, hit[0]], [1, hit[1]], [2, hit[2]], [3, hit[3]], [5, blurred], [6, scene], [7, focus]])];
      const encodeStage = (encoder, id) => {
        const p = encoder.beginComputePass({ label: id }); p.setPipeline(pipelines[id]);
        (id === 'source' ? sourceGroups : finalGroups).forEach((g, i) => p.setBindGroup(i, g));
        p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); p.end();
      };
      const readTextures = [corrected, blurred, scene, focus, raw];
      const reads = readTextures.map(() => buffer(ROW * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ));
      const queries = timestamps ? device.createQuerySet({ type: 'timestamp', count: 32 }) : null;
      if (queries) owned.push(queries);
      const queryResolve = timestamps ? buffer(256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC) : null;
      const queryRead = timestamps ? buffer(256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ) : null;
      const poison = new Uint16Array(W * H * 4).fill(POISON), optics = { apertureDiameter: .4, focusDistance: 2, fovScale: Math.tan(Math.PI / 6) };
      const records = [], above = new Map(), uniformPackets = new Map();
      const conditions = cost ? [['underwater', -1, true]] : [['above', 1, true], ['disabled', -1, false], ['underwater', -1, true]];
      for (const [condition, cameraY, enabled] of conditions) {
        const water = new Float32Array(32); water[0] = enabled ? 1 : 0; water[1] = 1; water[4] = 100;
        water[12] = water[17] = water[22] = water[28] = 1; water.set([0.08, 0.04, 0.02], 24);
        device.queue.writeBuffer(waterBuffer, 0, water); await save(condition + '-water.bin', water);
        for (const mode of [1, 2, 3]) {
          const u = new Float32Array(uniformSize / 4);
          const field = (name, values) => { const i = fields.indexOf(name); assert.ok(i >= 0); u.set(values, i * 4); };
          field('resolutionEyeTime', [W, H, 0, 0]); field('camPosFov', [0, cameraY, 0, 60]);
          field('camAnglesApertureFocus', [0, 0, optics.apertureDiameter, optics.focusDistance]);
          field('flags1', [0, 0, 0, mode]); field('flags2', [0, 1, 0, 0]);
          field('cameraForward', [0, 0, 1, 0]); field('cameraRight', [1, 0, 0, 0]); field('cameraUp', [0, 1, 0, 0]);
          field('sunDirIntensity', [0, 1, 0, 0]); field('bodyCenterRadius', [0, -6371000, 0, 0]); field('characterParams', [0, 6371000, 0, 0]);
          field('prevCamForward', [0, 0, 1, 0]); field('prevCamRight', [1, 0, 0, -1]); field('prevCamUp', [0, 1, 0, 0]);
          device.queue.writeBuffer(uniforms, 0, u);
          uniformPackets.set(mode, u);
          const name = `${condition}-mode${mode}`; await save(name + '-uniform.bin', u);
          let baseline;
          const variants = cost ? ['normal', 'repeat'] : ['omitted', 'normal', 'repeat', ...(condition === 'underwater' ? ['cpu-reference'] : [])];
          for (const variant of variants) {
            for (const t of [corrected, blurred, scene, focus]) upload(t, poison);
            if (variant === 'cpu-reference') {
              const cpu = new Uint16Array(originalWords);
              for (let p = 0; p < W * H; p++) if ((tags(p % W) & 16) && depths.getFloat32(p * 16 + 12, true) > 0)
                for (let c = 0; c < 3; c++) cpu[p * 4 + c] = half(decodeHalf(originalWords[p * 4 + c]) * Math.exp(-water[24 + c] * depths.getFloat32(p * 16 + 12, true)));
              upload(corrected, cpu); await save(name + '-cpu-source.bin', cpu);
            }
            const encoder = device.createCommandEncoder(), labels = [];
            const wrapped = { beginComputePass(descriptor = {}) {
              const i = labels.length; assert.ok(i < 16); labels.push(descriptor.label || 'unnamed');
              return encoder.beginComputePass({ ...descriptor, ...(queries ? { timestampWrites: { querySet: queries, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 } } : {}) });
            } };
            owner.beginFrame();
            if (variant !== 'omitted') {
              if (variant !== 'cpu-reference') encodeStage(wrapped, 'source');
              assert.equal(owner.encodeView({ enabled: true, key: 'mono', encoder: wrapped, depth: hit[0], color: corrected, target: blurred,
                inputRect: [0, 0, W, H], mode, seed: 0, ...optics }), true);
              encodeStage(wrapped, 'final');
            }
            readTextures.forEach((t, i) => encoder.copyTextureToBuffer({ texture: t }, { buffer: reads[i], bytesPerRow: ROW }, [W, H]));
            if (queries && labels.length) { encoder.resolveQuerySet(queries, 0, labels.length * 2, queryResolve, 0); encoder.copyBufferToBuffer(queryResolve, 0, queryRead, 0, labels.length * 16); }
            device.queue.submit([encoder.finish()]); owner.afterSubmit();
            const packets = [];
            for (const r of reads) { await r.mapAsync(GPUMapMode.READ); try { packets.push(Buffer.from(r.getMappedRange().slice(0))); } finally { r.unmap(); } }
            assert.deepEqual(packets[4], inputColor, 'Raw metering input mutated');
            let timing = null;
            if (queries && labels.length) {
              await queryRead.mapAsync(GPUMapMode.READ); let bytes;
              try { bytes = Buffer.from(queryRead.getMappedRange().slice(0, labels.length * 16)); } finally { queryRead.unmap(); }
              const first = bytes.readBigUInt64LE(0), last = bytes.readBigUInt64LE(bytes.length - 8);
              assert.ok(last >= first && last - first <= 120000000000n);
              const passes = []; let previousEnd = first;
              for (let i = 0; i < labels.length; i++) {
                const begin = bytes.readBigUInt64LE(i * 16), end = bytes.readBigUInt64LE(i * 16 + 8);
                assert.ok(begin >= previousEnd && end >= begin && end <= last, 'Invalid ordered timestamp packet');
                passes.push({ label: labels[i], gpuMs: end > begin ? Number(end - begin) / 1e6 : null }); previousEnd = end;
              }
              timing = { gpuMs: last > first ? Number(last - first) / 1e6 : null, labels,
                passes,
                scope: variant === 'cpu-reference' ? 'owner+optics only' : 'source+owner+optics including pass gaps',
                packet: await save(name + '-' + variant + '-timestamps.bin', bytes) };
            }
            if (variant === 'omitted') {
              for (const packet of packets.slice(0, 4)) for (let i = 0; i < packet.length; i += 2) assert.equal(packet.readUInt16LE(i), POISON);
            } else {
              for (let p = 0; p < W * H; p++) {
                const tag = tags(p % W), expectedAlpha = (tag & 64) || (tag & 2) ? 0 : 0x3c00;
                for (let c = 0; c < 4; c++) {
                  const offset = p * 8 + c * 2;
                  assert.ok(Number.isFinite(decodeHalf(packets[2].readUInt16LE(offset))));
                  if (c < 3) assert.equal(packets[2].readUInt16LE(offset), packets[1].readUInt16LE(offset), 'Optics reattenuated resolved radiance');
                  else assert.equal(packets[2].readUInt16LE(offset), expectedAlpha);
                }
                assert.equal(packets[3].readUInt16LE(p * 8), 0, 'Fast finish CoC must be zero');
                assert.equal(packets[3].readUInt16LE(p * 8 + 4), 0); assert.equal(packets[3].readUInt16LE(p * 8 + 6), 0);
                assert.equal(packets[0].readUInt16LE(p * 8 + 6), originalWords[p * 4 + 3]);
                const sourceDepth = depths.getFloat32(p * 16 + 12, true);
                const attenuated = condition === 'underwater' && (tag & 16) && sourceDepth > 0;
                for (let c = 0; c < 3; c++) {
                  const word = packets[0].readUInt16LE(p * 8 + c * 2);
                  if (!attenuated) assert.equal(word, originalWords[p * 4 + c], 'Source identity changed');
                  else {
                    const expected = decodeHalf(originalWords[p * 4 + c]) * Math.exp(-water[24 + c] * sourceDepth);
                    assert.ok(Math.abs(decodeHalf(word) - expected) <= Math.max(2 ** -24, expected * 0.003), 'Wrong source-depth attenuation');
                  }
                }
              }
              if (variant === 'normal') { baseline = packets; if (condition === 'above') above.set(mode, packets[2]); }
              if (variant === 'repeat') assert.deepEqual(packets[2], baseline[2]);
              if (condition === 'disabled') assert.deepEqual(packets[2], above.get(mode), 'Above/disabled must match exactly');
              if (variant === 'cpu-reference') for (let i = 0; i < packets[2].length; i += 8) for (let c = 0; c < 3; c++) {
                const a = decodeHalf(packets[2].readUInt16LE(i + c * 2)), b = decodeHalf(baseline[2].readUInt16LE(i + c * 2));
                assert.ok(Math.abs(a - b) <= Math.max(2 ** -23, Math.abs(b) * 0.004), 'CPU source-depth reference differs');
              }
              if (!cost && variant === 'normal' && condition === 'underwater') assert.notDeepEqual(packets[2], above.get(mode), 'Underwater control vacuous');
            }
            const artifacts = [];
            for (const [i, id] of ['source', 'owner', 'final', 'focus'].entries()) artifacts.push(await save(`${name}-${variant}-${id}.bin`, packets[i]));
            if (variant === 'normal') {
              const png = new PNG({ width: W, height: H });
              for (let p = 0; p < W * H; p++) { for (let c = 0; c < 3; c++) { const v = decodeHalf(packets[2].readUInt16LE(p * 8 + c * 2)); png.data[p * 4 + c] = Math.round(255 * (v / (1 + v)) ** (1 / 2.2)); } png.data[p * 4 + 3] = 255; }
              artifacts.push(await save(`${condition}-${['', 'Multiply', 'Noise', 'Smooth'][mode]}.png`, PNG.sync.write(png)));
            }
            records.push({ condition, mode, variant, artifacts, timing, passed: true });
          }
        }
      }
      let batchTiming = { available: false, reason: timestamps && fixtureMode === 'paired'
        ? 'Replaced by ordered A/B/A; see pairedTiming' : 'Adapter lacks timestamp-query; no CPU wall-time substitute' };
      let pairedTiming = null;
      if (timestamps && fixtureMode === 'paired') {
        const controlSource = ray.createRayDofCoherentGatherWGSL();
        await save('paired-control-gather.wgsl', Buffer.from(controlSource));
        const control = createWebGPUDofOwner({ device, coherent: true, shaderFactories: {
          prefilter: ray.createRayDofCoherentPrefilterWGSL, reduce: ray.createRayDofCoherentReduceWGSL,
          gather: () => controlSource, composite: ray.createRayDofCompositeWGSL,
        } });
        extraOwners.push(control); await control.prepare({ enabled: true });
        const warmup = 32, measuredCount = 12, count = warmup + measuredCount;
        const querySet = device.createQuerySet({ type: 'timestamp', count: 2 }); owned.push(querySet);
        const resolve = buffer(256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
        const readback = buffer(count * 256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const cohorts = [], images = [];
        device.queue.writeBuffer(uniforms, 0, uniformPackets.get(3));
        for (const [id, activeOwner] of [['control-before', control], ['split', owner], ['control-after', control]]) {
          for (let i = 0; i < count; i++) {
            const encoder = device.createCommandEncoder(); activeOwner.beginFrame();
            encoder.beginComputePass({ timestampWrites: { querySet, beginningOfPassWriteIndex: 0 } }).end();
            encodeStage(encoder, 'source');
            activeOwner.encodeView({ enabled: true, key: 'mono', encoder, depth: hit[0], color: corrected,
              target: blurred, inputRect: [0, 0, W, H], mode: 3, seed: 0, ...optics });
            encodeStage(encoder, 'final');
            encoder.beginComputePass({ timestampWrites: { querySet, endOfPassWriteIndex: 1 } }).end();
            encoder.resolveQuerySet(querySet, 0, 2, resolve, 0);
            encoder.copyBufferToBuffer(resolve, 0, readback, i * 256, 16);
            if (i === count - 1) encoder.copyTextureToBuffer({ texture: scene }, { buffer: reads[2], bytesPerRow: ROW }, [W, H]);
            device.queue.submit([encoder.finish()]); activeOwner.afterSubmit();
          }
          await readback.mapAsync(GPUMapMode.READ); let bytes;
          try { bytes = Buffer.from(readback.getMappedRange().slice(0)); } finally { readback.unmap(); }
          const rows = Array.from({ length: count }, (_, i) => {
            const a = bytes.readBigUInt64LE(i * 256), b = bytes.readBigUInt64LE(i * 256 + 8);
            assert.ok(b > a && b - a < 120000000000n);
            return { index: i, warmup: i < warmup, gpuMs: Number(b - a) / 1e6 };
          });
          const sorted = rows.slice(warmup).map(r => r.gpuMs).sort((a, b) => a - b);
          cohorts.push({ id, rows, medianGpuMs: (sorted[5] + sorted[6]) / 2, p95GpuMs: sorted[11],
            packet: await save('paired-' + id + '-timestamps.bin', bytes) });
          await reads[2].mapAsync(GPUMapMode.READ); let image;
          try { image = Buffer.from(reads[2].getMappedRange().slice(0)); } finally { reads[2].unmap(); }
          images.push(image); await save('paired-' + id + '-final.bin', image);
        }
        assert.deepEqual(images[0], images[2], 'Control output changed across paired workload');
        let rgbAbsoluteSum = 0, rgbMaximum = 0;
        for (let p = 0; p < W * H; p++) for (let c = 0; c < 3; c++) {
          const a = decodeHalf(images[0].readUInt16LE(p * 8 + c * 2)), b = decodeHalf(images[1].readUInt16LE(p * 8 + c * 2));
          assert.ok(Number.isFinite(a) && Number.isFinite(b)); const delta = Math.abs(a - b);
          rgbAbsoluteSum += delta; rgbMaximum = Math.max(rgbMaximum, delta);
        }
        const [before, candidate, after] = cohorts.map(c => c.medianGpuMs);
        const controlDrift = Math.abs(after - before) / ((after + before) / 2);
        pairedTiming = { cohorts, warmupFramesPerCohort: warmup, measuredFramesPerCohort: measuredCount,
          controlDrift, stable: controlDrift <= .05,
          speedGate: controlDrift <= .05 && candidate <= .8 * Math.min(before, after),
          scope: 'Controlled correction+DOF+optics; excludes reactive masks/motion, not game FPS',
          exactControlImages: true, splitImageDelta: { meanAbsolute: rgbAbsoluteSum / (W * H * 3), maximumAbsolute: rgbMaximum },
          imageEquivalenceAccepted: false };
        await control.dispose();
      } else if (timestamps) {
        const count = 10, warmup = 2, querySet = device.createQuerySet({ type: 'timestamp', count: 2 }); owned.push(querySet);
        const resolve = buffer(256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
        const readback = buffer(count * 256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const modes = [];
        for (const mode of [1, 2, 3]) {
          // The last condition is underwater; all ten frames in this batch use
          // the same packet, so queue writes cannot alias differing frame values.
          device.queue.writeBuffer(uniforms, 0, uniformPackets.get(mode));
          for (let i = 0; i < count; i++) {
            const encoder = device.createCommandEncoder(); owner.beginFrame();
            encoder.beginComputePass({ label: 'full-chain-begin-marker', timestampWrites: {
              querySet, beginningOfPassWriteIndex: 0,
            } }).end();
            encodeStage(encoder, 'source');
            assert.equal(owner.encodeView({ enabled: true, key: 'mono', encoder, depth: hit[0], color: corrected, target: blurred,
              inputRect: [0, 0, W, H], mode, seed: 0, ...optics }), true);
            encodeStage(encoder, 'final');
            encoder.beginComputePass({ label: 'full-chain-end-marker', timestampWrites: {
              querySet, endOfPassWriteIndex: 1,
            } }).end();
            encoder.resolveQuerySet(querySet, 0, 2, resolve, 0);
            encoder.copyBufferToBuffer(resolve, 0, readback, i * 256, 16);
            device.queue.submit([encoder.finish()]); owner.afterSubmit();
          }
          // One map/fence after all ten submissions, never a per-frame wait.
          await readback.mapAsync(GPUMapMode.READ); let bytes;
          try { bytes = Buffer.from(readback.getMappedRange().slice(0)); } finally { readback.unmap(); }
          const rows = [];
          for (let i = 0; i < count; i++) {
            const begin = bytes.readBigUInt64LE(i * 256), end = bytes.readBigUInt64LE(i * 256 + 8);
            assert.ok(end >= begin && end - begin <= 120000000000n, 'Invalid full-chain marker timestamps');
            rows.push({ index: i, warmup: i < warmup, gpuMs: end > begin ? Number(end - begin) / 1e6 : null });
          }
          const measured = rows.slice(warmup), allMeasurable = measured.every(r => r.gpuMs !== null);
          const sorted = allMeasurable ? measured.map(r => r.gpuMs).sort((a, b) => a - b) : [];
          modes.push({ mode, rows, allMeasurable, unmeasurableCount: measured.filter(r => r.gpuMs === null).length,
            medianGpuMs: allMeasurable ? (sorted[3] + sorted[4]) / 2 : null,
            p95GpuMs: allMeasurable ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null,
            packet: await save(`underwater-mode${mode}-batched-timestamps.bin`, bytes) });
        }
        batchTiming = { available: true, condition: 'underwater', framesPerMode: count, discardedWarmupFrames: warmup,
          measuredFrames: count - warmup, markers: 'Two empty compute passes around source correction + owner passes + resolved optics; includes inter-pass gaps and marker overhead',
          p95Definition: 'Nearest-rank over all eight measurable retained samples; otherwise null',
          scope: `${W}x${H} controlled fixture GPU intervals, not FPS or whole-game performance acceptance`, modes };
      }
      await owner.dispose(); assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      result = { passed: true, fixtureMode, width: W, height: H,
        fixtureSource: { width: 128, height: 80, colorSha256: sha(retainedColor), depthSha256: sha(retainedDepth),
          resampling: cost ? 'Nearest source floor(x*128/960), floor(y*80/544); no new authored scene' : 'None; exact retained input bytes' },
        controls: { aboveDisabledByteComparison: !cost, underwaterContrastAgainstAbove: !cost,
          omittedDispatchPoison: !cost, cpuPrecorrectedReference: !cost,
          costModeOmissions: cost ? 'Above/disabled, omitted and CPU-reference variants intentionally skipped to bound artifacts; per-pixel source attenuation, raw input, finite/alpha and repeat checks remain' : null },
        costScope: fixtureMode === 'paired'
          ? '960x544 controlled correction+DOF+optics; three A/B/A cohorts of 32 warmup and 12 measured frames; not game FPS'
          : cost ? '960x544 resampled retained component workload; six readback cases and three ten-frame GPU batches, not an ordinary scene/frame or FPS measurement' : null,
        sourceSha256: Object.fromEntries(Object.entries(sources).map(([id, code]) => [id, sha(code)])),
        uniformBytes: fields.length * 16, allocatedUniformBytes: uniformSize, inputPins, compileMs,
        compileMsScope: 'Host duration from before createShaderModule through compilation diagnostics and pipeline creation await',
        materialTagRoles: { 0: 'ordinary', 18: 'late character', 48: 'non-character late provenance only', 80: 'late rigid (bit64)' },
        ownerPreparation: prepared.stages,
        adapter: adapter.info.description, timestampsAvailable: timestamps, batchTiming, pairedTiming, records, errors,
        cpuReferenceComparison: 'Half-quantized CPU exp reference, relative 0.004 tolerance; NOT bit-exact GPU transcendental attestation',
        scope: 'Controlled correction+owner+final optics with diagnostic PNGs. Not ordinary game, post-history, native, filled-disk bokeh quality or FPS acceptance',
        gatherVariant, visualQualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false };
    } catch (error) { failure = error; }
    finally {
      for (const extra of extraOwners) {
        try { if (extra.getStatus().frameOpen) extra.discardFrame(); await extra.dispose(); } catch (e) { cleanupErrors.push(e); }
      }
      try { if (owner?.getStatus().frameOpen) owner.discardFrame(); await owner?.dispose(); } catch (e) { cleanupErrors.push(e); }
      for (const r of owned) { try { r.destroy(); } catch (e) { cleanupErrors.push(e); } }
      closing = true; let destroyed = false;
      try { device.destroy(); destroyed = true; } catch (e) { cleanupErrors.push(e); }
      if (destroyed) { let timer; try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Device destruction timeout')), 2000); })]); }
        catch (e) { cleanupErrors.push(e); } finally { clearTimeout(timer); } }
      try { device.removeEventListener('uncapturederror', onError); } catch (e) { cleanupErrors.push(e); }
    }
    if (failure || cleanupErrors.length) throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], 'DOF final chain failed');
    assert.deepEqual(errors, []); return { ...result, cleanupErrors: [] };
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report)); return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  runDofFinalChain(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
