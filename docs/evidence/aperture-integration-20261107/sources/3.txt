import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { packApertureIntegrationFrame } from '../engine/render/aperture-integration-frame.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 20, H = 12, VW = 13, VH = 9;
const INPUT = [3, 0, VW, VH], OUTPUT = [1, 2, VW, VH];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const halfAt = (bytes, pixel, channel) => decodeHalf(bytes.readUInt16LE(pixel * 8 + channel * 2));
const nearF32 = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 8 * 2 ** -23 * Math.max(1, Math.abs(expected)), label);

export async function runApertureIntegration([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output), 'Require absolute Dawn index.js and NEW absolute output');
  await mkdir(output);
  const pins = {}, save = async (name, data) => {
    const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: hash(bytes) };
  };
  const priorRoot = new URL('../docs/evidence/aperture-direct-20261107/gpu/', import.meta.url);
  const priorBytes = await readFile(new URL('report.json', priorRoot)), prior = JSON.parse(priorBytes);
  assert.deepEqual(prior.inputRect, INPUT); assert.deepEqual(prior.targetSize, [W, H]);
  await save('prior-report.json', priorBytes);
  const inputNames = ['headlamp-left-sampled-hdr.bin', 'headlamp-right-sampled-hdr.bin', 'headlamp-central-sampled-hdr.bin'];
  const samples = [];
  for (const file of inputNames) {
    const bytes = await readFile(new URL(file, priorRoot)), pin = prior.pins[file];
    assert.ok(pin); assert.equal(bytes.length, W * H * 8); assert.equal(pin.bytes, bytes.length); assert.equal(hash(bytes), pin.sha256);
    samples.push(bytes); await save(file, bytes);
  }
  const original = Buffer.from(samples[2]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) original.writeUInt16LE((x + y) % 2 ? 0x3600 : 0x3900, (y * W + x) * 8 + 6);
  await save('original-alpha-stripes.bin', original);
  const { ray } = await loadRayTransport('glass');
  const sources = { accumulate: ray.createRayApertureAccumulateWGSL(), resolve: ray.createRayApertureResolveWGSL() };
  for (const [name, code] of Object.entries(sources)) await save(name + '.wgsl', code);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter); assert.equal(adapter.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = [], cleanupErrors = [];
    let failure, closing = false, result;
    const onError = event => errors.push(String(event.error?.message ?? event.error));
    device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push('Device lost: ' + info.message); });
    device.pushErrorScope('validation');
    try {
      const own = resource => { owned.push(resource); return resource; };
      const buffer = (data, usage) => {
        const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
        if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
      };
      const texture = (format, width, height) => own(device.createTexture({ size: [width, height], format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
      const upload = (target, bytes, stride) => device.queue.writeTexture({ texture: target }, bytes, { bytesPerRow: target.width * stride }, [target.width, target.height]);
      const layouts = {}, pipelines = {}, compileMs = {};
      for (const [name, code] of Object.entries(sources)) {
        const start = performance.now(), module = device.createShaderModule({ code });
        const info = await module.getCompilationInfo(); assert.deepEqual(info.messages.filter(m => m.type === 'error'), []);
        layouts[name] = device.createBindGroupLayout({ entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 48 } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
          { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: name === 'accumulate' ? 'rgba32float' : 'rgba16float' } },
        ] });
        pipelines[name] = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layouts[name]] }),
          compute: { module, entryPoint: name === 'accumulate' ? 'apertureAccumulateMain' : 'apertureResolveMain' } });
        compileMs[name] = performance.now() - start;
      }
      async function readTexture(target, stride, filename) {
        const row = Math.ceil(target.width * stride / 256) * 256;
        const read = buffer(row * target.height, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: row }, [target.width, target.height]);
        device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
        let bytes;
        try {
          const mapped = Buffer.from(read.getMappedRange());
          bytes = Buffer.concat(Array.from({ length: target.height }, (_, y) => Buffer.from(mapped.subarray(y * row, y * row + target.width * stride))));
        } finally { read.unmap(); }
        await save(filename, bytes); return bytes;
      }
      const poisonMean = Buffer.alloc(VW * VH * 16), poisonResult = Buffer.alloc(W * H * 8);
      for (let i = 0; i < poisonMean.length; i += 4) poisonMean.writeUInt32LE(0x7fc0a111, i);
      for (let i = 0; i < poisonResult.length; i += 2) poisonResult.writeUInt16LE(0x7e11, i);
      const controls = [
        { name: 'full', mask: [1, 1, 1, 1], indices: [0, 1, 2], enabled: true },
        { name: 'partial', mask: [1, 0, 0, 1], indices: [0, 1, 2], enabled: true },
        { name: 'zero', mask: [0, 0, 0, 0], indices: [0, 1, 2], enabled: true },
        { name: 'old-count-mismatch', mask: [1, 1, 1, 1], indices: [1, 2], enabled: true, badOld: true },
        { name: 'incomplete-final', mask: [1, 1, 1, 1], indices: [0, 1], enabled: true },
        { name: 'off', mask: [1, 1, 1, 1], indices: [0], enabled: false },
        { name: 'capacity', mask: [1, 1, 1, 1], indices: [0, 1, 2], enabled: true, capacity: true },
        { name: 'constant-max', kind: 'synthetic-constant-max', mask: [1, 1, 1, 1], indices: [0, 1, 2], enabled: true,
          halfwordPattern: [[0x7bff, 0x7bff, 0x7bff, 0x7e11], [0x7bff, 0x7bff, 0x7bff, 0x7e11], [0x7bff, 0x7bff, 0x7bff, 0x7e11]] },
        { name: 'signed-mixed', kind: 'synthetic-signed-mixed', mask: [1, 1, 1, 1], indices: [0, 1, 2], enabled: true,
          halfwordPattern: [[0x7bff, 0xfbff, 0x0c00, 0x7e11], [0x7bff, 0x7bff, 0x0c00, 0x7e11], [0xfbff, 0x7bff, 0x0c00, 0x7e11]] },
      ];
      const records = [];
      for (const c of controls) {
        const meanSize = c.capacity ? [32, 16] : [VW, VH], maskSize = c.capacity ? [4, 2] : [2, 2];
        const meanWidth = meanSize[0];
        const maskData = Uint32Array.from(c.capacity ? [1, 1, 0, 0, 1, 1, 0, 0] : c.mask);
        const demand = own(device.createTexture({ size: maskSize, format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        device.queue.writeTexture({ texture: demand }, maskData, { bytesPerRow: maskSize[0] * 4 }, maskSize);
        await save(c.name + '-mask.bin', maskData);
        const isSelected = (x, y) => (c.mask[Math.floor(y / 8) * 2 + Math.floor(x / 8)] & 1) !== 0;
        const sourceBytes = c.halfwordPattern ? c.halfwordPattern.map(pattern => {
          const bytes = Buffer.alloc(W * H * 8);
          for (let p = 0; p < W * H; p++) pattern.forEach((word, channel) => bytes.writeUInt16LE(word, p * 8 + channel * 2));
          return bytes;
        }) : samples.map(bytes => Buffer.from(bytes));
        if (c.halfwordPattern) {
          const expectedSamples = c.name === 'constant-max'
            ? [[65504, 65504, 65504], [65504, 65504, 65504], [65504, 65504, 65504]]
            : [[65504, -65504, 2 ** -12], [65504, 65504, 2 ** -12], [-65504, 65504, 2 ** -12]];
          sourceBytes.forEach((bytes, i) => {
            expectedSamples[i].forEach((expected, channel) => assert.equal(halfAt(bytes, 0, channel), expected));
            assert.ok(Number.isNaN(halfAt(bytes, 0, 3)), 'Synthetic sample alpha must not become a count or resolved alpha');
          });
          const expectedFinal = c.name === 'constant-max' ? [65504, 65504, 65504] : [65504 / 3, 65504 / 3, 2 ** -12];
          expectedFinal.forEach((expected, channel) => assert.equal(sourceBytes.reduce((sum, bytes) => sum + halfAt(bytes, 0, channel), 0) / 3, expected));
        }
        // Poison inactive source pixels to exercise masked-read independence.
        for (const bytes of sourceBytes) for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) if (!isSelected(x, y))
          for (let channel = 0; channel < 4; channel++) bytes.writeUInt16LE(0x7e11, (y * W + x + INPUT[0]) * 8 + channel * 2);
        const actualCaseInputSamples = sourceBytes;
        const sourceTextures = sourceBytes.map(bytes => { const t = texture('rgba16float', W, H); upload(t, bytes, 8); return t; });
        const originalTexture = texture('rgba16float', W, H); upload(originalTexture, original, 8);
        const means = [texture('rgba32float', ...meanSize), texture('rgba32float', ...meanSize)];
        const casePoison = c.capacity ? Buffer.alloc(meanSize[0] * meanSize[1] * 16) : poisonMean;
        if (c.capacity) for (let i = 0; i < casePoison.length; i += 4) casePoison.writeUInt32LE(0x7fc0a111, i);
        const old = Buffer.from(casePoison);
        if (c.badOld) for (let p = 0; p < VW * VH; p++) { old.writeFloatLE(100, p * 16); old.writeFloatLE(0, p * 16 + 4); old.writeFloatLE(0, p * 16 + 8); old.writeFloatLE(7, p * 16 + 12); }
        upload(means[0], old, 16); upload(means[1], casePoison, 16);
        await save(c.name + '-initial-mean.bin', old);
        let current = 0, lastMean, maximumMeanError = 0;
        const snapshots = [];
        const dispatch = async (name, packet, source, meanIn, out) => {
          const u = buffer(packet, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
          const group = device.createBindGroup({ layout: layouts[name], entries: [
            { binding: 0, resource: { buffer: u } }, { binding: 1, resource: source.createView() },
            { binding: 2, resource: meanIn.createView() }, { binding: 3, resource: demand.createView() }, { binding: 4, resource: out.createView() },
          ] });
          const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
          pass.setPipeline(pipelines[name]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(2, 2); pass.end(); device.queue.submit([encoder.finish()]);
        };
        for (const index of c.indices) {
          const next = 1 - current;
          const packet = packApertureIntegrationFrame({ sourceSize: [W, H], targetSize: meanSize, inputRect: INPUT,
            outputRect: [0, 0, VW, VH], sampleIndex: index, sampleCount: 3, enabled: c.enabled });
          await save(`${c.name}-step${index}-frame.bin`, packet);
          await dispatch('accumulate', packet, sourceTextures[index], means[current], means[next]);
          const bytes = await readTexture(means[next], 16, `${c.name}-step${index}-mean.bin`);
          if (!c.enabled) assert.deepEqual(bytes, casePoison);
          else for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) {
            const pixel = y * meanWidth + x, sourcePixel = y * W + x + INPUT[0];
            const valid = isSelected(x, y) && !c.badOld;
            assert.equal(bytes.readFloatLE(pixel * 16 + 12), valid ? index + 1 : 0);
            for (let channel = 0; channel < 3; channel++) {
              // Independent arithmetic mean of actual case inputs, not an online
              // recurrence copied from the WGSL under test.
              const expected = valid ? actualCaseInputSamples.slice(0, index + 1).reduce((sum, sample) => sum + halfAt(sample, sourcePixel, channel), 0) / (index + 1) : 0;
              const actual = bytes.readFloatLE(pixel * 16 + channel * 4); assert.ok(Number.isFinite(actual));
              nearF32(actual, expected, `${c.name}: mean ${x},${y}/${channel}`);
              maximumMeanError = Math.max(maximumMeanError, Math.abs(actual - expected));
            }
          }
          for (let y = 0; y < meanSize[1]; y++) for (let x = 0; x < meanWidth; x++) if (x >= VW || y >= VH) {
            const offset = (y * meanWidth + x) * 16;
            assert.deepEqual(bytes.subarray(offset, offset + 16), casePoison.subarray(offset, offset + 16), 'Outside active mean capacity changed');
          }
          snapshots.push({ sampleIndex: index, file: `${c.name}-step${index}-mean.bin` });
          current = next; lastMean = bytes;
        }
        const target = texture('rgba16float', W, H); upload(target, poisonResult, 8);
        const packet = packApertureIntegrationFrame({ sourceSize: [W, H], targetSize: [W, H], inputRect: INPUT, outputRect: OUTPUT,
          sampleIndex: 2, sampleCount: 3, enabled: c.enabled });
        await save(c.name + '-resolve-frame.bin', packet);
        await dispatch('resolve', packet, originalTexture, means[current], target);
        const resolved = await readTexture(target, 8, c.name + '-resolved.bin');
        let selectedMeans = 0, fallbackPixels = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const lx = x - OUTPUT[0], ly = y - OUTPUT[1], inside = lx >= 0 && lx < VW && ly >= 0 && ly < VH;
          const offset = (y * W + x) * 8;
          if (!inside || !c.enabled) { assert.deepEqual(resolved.subarray(offset, offset + 8), poisonResult.subarray(offset, offset + 8)); continue; }
          const originalPixel = ly * W + lx + INPUT[0];
          assert.equal(resolved.readUInt16LE(offset + 6), original.readUInt16LE(originalPixel * 8 + 6));
          const complete = isSelected(lx, ly) && lastMean.readFloatLE((ly * meanWidth + lx) * 16 + 12) === 3;
          if (complete) selectedMeans++; else fallbackPixels++;
          for (let channel = 0; channel < 3; channel++) {
            const actualWord = resolved.readUInt16LE(offset + channel * 2);
            if (!complete) assert.equal(actualWord, original.readUInt16LE(originalPixel * 8 + channel * 2));
            else {
              const expected = actualCaseInputSamples.reduce((sum, sample) => sum + halfAt(sample, originalPixel, channel), 0) / 3;
              const actual = decodeHalf(actualWord); assert.ok(Number.isFinite(actual));
              // One conservative binary16 ULP plus the tested F32 mean budget;
              // do not assume a particular hardware tie-rounding direction.
              assert.ok(Math.abs(actual - expected) <= 2 ** -10 * Math.max(Math.abs(expected), 2 ** -14) + 2 ** -24 + 8 * 2 ** -23 * Math.max(1, Math.abs(expected)));
            }
          }
        }
        if (c.enabled) {
          assert.equal(selectedMeans, ['full', 'capacity', 'constant-max', 'signed-mixed'].includes(c.name) ? 117 : c.name === 'partial' ? 69 : 0);
          assert.equal(selectedMeans + fallbackPixels, 117);
        }
        for (let i = 0; i < 3; i++) {
          const bytes = await readTexture(sourceTextures[i], 8, `${c.name}-sample${i}-unchanged.bin`);
          assert.deepEqual(bytes, sourceBytes[i]);
        }
        assert.deepEqual(await readTexture(originalTexture, 8, c.name + '-original-unchanged.bin'), original);
        records.push({ ...c, kind: c.kind ?? 'retained-aperture-direct', meanSize, maskSize, snapshots, selectedMeans, fallbackPixels, maximumMeanError, alphaExact: true, rawInputsUnchanged: true, passed: true });
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      result = { executionPassed: true, adapter: adapter.info.description, sourceSize: [W, H], inputRect: INPUT, outputRect: OUTPUT, meanSize: [VW, VH],
        inputNames, sampleCount: 3, alphaHalfWords: [0x3600, 0x3900], compileMs, records, errors,
        sourceHashes: Object.fromEntries(Object.entries(sources).map(([name, code]) => [name, hash(code)])),
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Equal arithmetic integration of three retained actual aperture Direct HDR samples plus explicit signed/max-half synthetic stress controls; not uniform-disc quadrature, temporal history, complete DOF, native runtime or FPS acceptance' };
    } catch (error) { failure = error; }
    finally {
      for (const resource of owned) try { resource.destroy(); } catch (error) { cleanupErrors.push(error); }
      closing = true; let destroyed = false;
      try { device.destroy(); destroyed = true; } catch (error) { cleanupErrors.push(error); }
      if (destroyed) { let timer;
        try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Device destruction deadline exceeded')), 2000); })]); }
        catch (error) { cleanupErrors.push(error); } finally { clearTimeout(timer); }
      }
      try { device.removeEventListener('uncapturederror', onError); } catch (error) { cleanupErrors.push(error); }
    }
    if (failure || cleanupErrors.length) throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], 'Aperture integration fixture failed');
    assert.deepEqual(errors, []); return { ...result, cleanupErrors: [] };
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: report.executionPassed, cases: report.records.length, errors: report.errors }));
  return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  runApertureIntegration(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
