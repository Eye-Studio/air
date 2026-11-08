import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { createOpticalTemporalResolveWGSL, createOpticalTemporalDisplayWGSL } from '../shaders/webgpu/optical-temporal-resolve.mjs';
import { packOpticalTemporalSettings } from '../engine/render/optical-temporal-settings.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { resolveOpticalTemporalReference } from './optical-temporal-reference.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const W = 96, H = 64, pixels = W * H;
const rgba = value => Float32Array.from({ length: pixels * 4 }, (_, i) => value[i % 4]);
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const root = new URL('../docs/evidence/aperture-transport-material-20261108/', import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root)));
  const load = async name => {
    const pin = index.priorArtifacts[name], stored = await readFile(new URL(pin.file, root)); assert.equal(sha(stored), pin.storedSha256);
    const bytes = pin.compressed ? gunzipSync(stored) : stored; assert.equal(sha(bytes), pin.sha256); await save('input-' + name, bytes); return bytes;
  };
  const raw = await load('samples64.bin'), finiteReference = await load('reference64-f64.bin');
  const receipts = JSON.parse(await load('report.json')); assert.deepEqual(receipts.size, [W, H]);
  const frames = Array.from({ length: 64 }, (_, s) => {
    const image = new Float32Array(pixels * 4);
    for (const [t, [ox, oy, width, height]] of receipts.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) image[((oy + y) * W + ox + x) * 4 + c] = decodeHalf(raw.readUInt16LE((t * 64 + s) * receipts.sampleBytes + y * receipts.sampleRow + x * 8 + c * 2));
    return image;
  });
  const code = createOpticalTemporalResolveWGSL(), displayCode = createOpticalTemporalDisplayWGSL();
  await save('temporal.wgsl', code); await save('display.wgsl', displayCode);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false, failure;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const own = x => (owned.push(x), x);
    const texture = (format = 'rgba32float') => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const uniform = own(device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    const current = Array.from({ length: 5 }, () => texture());
    const histories = Array.from({ length: 2 }, () => ['rgba32float', 'rgba32float', 'rgba16float', 'rgba8unorm'].map(texture));
    const display = texture('rgba16float');
    const storage = ['rgba32float', 'rgba32float', 'rgba16float', 'rgba8unorm'];
    const entries = [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 32 } },
      ...Array.from({ length: 9 }, (_, i) => ({ binding: i + 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } })),
      ...storage.map((format, i) => ({ binding: i + 10, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } }))];
    const layout = device.createBindGroupLayout({ entries });
    try {
      device.pushErrorScope('validation');
      const module = device.createShaderModule({ code }); assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: 'opticalTemporalMain' } });
      const dl = device.createBindGroupLayout({ entries: [0, 1].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } })).concat([
        { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } }]) });
      const dm = device.createShaderModule({ code: displayCode }); assert.deepEqual((await dm.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const dp = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [dl] }), compute: { module: dm, entryPoint: 'opticalTemporalDisplayMain' } });
      const upload = (t, data, bpp = 16) => device.queue.writeTexture({ texture: t }, data, { bytesPerRow: W * bpp }, [W, H]);
      const guide = rgba([4, 4, 8, 1]), normal = rgba([0, 1, 0, 0]), motion = rgba([0, 0, 1, 0]), reactive = rgba([0, 0, 0, 1]);
      await save('guide.bin', guide); await save('normal.bin', normal); await save('motion.bin', motion); await save('reactive.bin', reactive);
      [guide, normal, motion, reactive].forEach((data, i) => upload(current[i + 1], data));
      const dispatch = (prev, next, sample, historyValid) => {
        upload(current[0], sample); device.queue.writeBuffer(uniform, 0, packOpticalTemporalSettings({ width: W, height: H, historyValid }));
        const bind = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: uniform } },
          ...[...current, ...prev, ...next].map((t, i) => ({ binding: i + 1, resource: t.createView() }))] });
        const e = device.createCommandEncoder(), p = e.beginComputePass();
        p.setPipeline(pipeline); p.setBindGroup(0, bind); p.dispatchWorkgroups(W / 8, H / 8); p.end(); device.queue.submit([e.finish()]);
      };
      const read = async (t, bpp = 16) => {
        const stride = Math.ceil(W * bpp / 256) * 256;
        const b = own(device.createBuffer({ size: stride * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
        const e = device.createCommandEncoder(); e.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: stride }, [W, H]); device.queue.submit([e.finish()]);
        await b.mapAsync(GPUMapMode.READ); let bytes; try { const mapped = new Uint8Array(b.getMappedRange()); bytes = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(mapped.subarray(y * stride, y * stride + W * bpp)))); } finally { b.unmap(); }
        return bytes;
      };
      let last;
      for (let s = 0; s < 64; s++) { dispatch(histories[s % 2], histories[1 - s % 2], frames[s], s > 0); last = histories[1 - s % 2]; }
      const mean = await read(last[0]); await save('mean64-f32.bin', mean);
      let maximumError = 0;
      for (let i = 0; i < pixels; i++) {
        assert.equal(mean.readFloatLE(i * 16 + 12), 64);
        for (let c = 0; c < 3; c++) maximumError = Math.max(maximumError, Math.abs(mean.readFloatLE(i * 16 + c * 4) - finiteReference.readDoubleLE((i * 4 + c) * 8)));
      }
      assert.ok(maximumError < .0001, String(maximumError));
      const db = device.createBindGroup({ layout: dl, entries: [last[0], current[0], display].map((t, binding) => ({ binding, resource: t.createView() })) });
      const e = device.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(dp); p.setBindGroup(0, db); p.dispatchWorkgroups(W / 8, H / 8); p.end(); device.queue.submit([e.finish()]);
      const shown = await read(display, 8); await save('display64-f16.bin', shown);
      for (let i = 0; i < pixels; i++) assert.equal(decodeHalf(shown.readUInt16LE(i * 8 + 6)), frames[63][i * 4 + 3]);
      const png = new PNG({ width: W, height: H });
      for (let i = 0; i < pixels; i++) {
        for (let c = 0; c < 3; c++) { const x = Math.max(0, mean.readFloatLE(i * 16 + c * 4)); png.data[i * 4 + c] = Math.round(255 * Math.pow(x / (1 + x), 1 / 2.2)); }
        png.data[i * 4 + 3] = 255;
      }
      await save('preview.png', PNG.sync.write(png));
      // Each negative control starts from the same accepted 64-sample history.
      const controls = [], controlErrors = [];
      const priorMean = Float32Array.from({ length: pixels * 4 }, (_, i) => mean.readFloatLE(i * 4));
      for (const id of ['reset', 'depth', 'normal', 'key', 'coc-sign', 'coc-radius', 'reactive', 'motion-invalid', 'motion-outside', 'previous-reactive', 'nonfinite', 'bilinear', 'local-depth', 'low-coverage', 'coc-tiny-sign']) {
        const inputs = [guide.slice(), normal.slice(), motion.slice(), reactive.slice()];
        if (id === 'depth') for (let i = 0; i < pixels; i++) inputs[0][i * 4 + 1] = 2;
        if (id === 'normal') for (let i = 0; i < pixels; i++) { inputs[1][i * 4 + 1] = 0; inputs[1][i * 4] = 1; }
        if (id === 'key') for (let i = 0; i < pixels; i++) inputs[0][i * 4 + 3] = 2;
        if (id.startsWith('coc-')) for (let i = 0; i < pixels; i++) inputs[0][i * 4 + 2] = id === 'coc-sign' ? -8 : id === 'coc-tiny-sign' ? -1e-30 : 10;
        const oldGuide = guide.slice();
        if (id === 'coc-tiny-sign') { for (let i = 0; i < pixels; i++) oldGuide[i * 4 + 2] = 1e-30; upload(last[1], oldGuide); }
        if (id === 'reactive') for (let i = 0; i < pixels; i++) inputs[3][i * 4] = 1;
        if (id === 'motion-invalid') for (let i = 0; i < pixels; i++) inputs[2][i * 4 + 2] = 0;
        if (id === 'motion-outside') for (let i = 0; i < pixels; i++) inputs[2][i * 4] = 1000;
        if (id === 'nonfinite') for (let i = 0; i < pixels; i++) inputs[0][i * 4] = NaN;
        if (id === 'bilinear') for (let i = 0; i < pixels; i++) { inputs[2][i * 4] = .375; inputs[2][i * 4 + 1] = -.25; }
        if (id === 'local-depth') for (let i = 0; i < pixels; i += 2) inputs[0][i * 4 + 1] = 2;
        if (id === 'low-coverage') for (let i = 0; i < pixels; i++) inputs[2][i * 4] = i % W + .75;
        if (id === 'previous-reactive') upload(last[3], Uint8Array.from({ length: pixels * 4 }, (_, i) => i % 4 === 0 || i % 4 === 3 ? 255 : 0), 4);
        inputs.forEach((data, i) => upload(current[i + 1], data));
        dispatch(last, histories[1], frames[0], id !== 'reset');
        const result = await read(histories[1][0]); await save(`control-${id}.bin`, result);
        const previousReactive = reactive.slice();
        if (id === 'previous-reactive') for (let i = 0; i < pixels; i++) previousReactive[i * 4] = 1;
        const expected = resolveOpticalTemporalReference({ width: W, height: H, sample: frames[0], guide: inputs[0], normal: inputs[1], motion: inputs[2], reactive: inputs[3],
          prevMean: priorMean, prevGuide: oldGuide, prevNormal: normal, prevReactive: previousReactive, historyValid: id !== 'reset' }).nextMean;
        let maximum = 0;
        for (let i = 0; i < expected.length; i++) maximum = Math.max(maximum, Math.abs(result.readFloatLE(i * 4) - expected[i]));
        assert.ok(maximum < .0001, `${id}: ${maximum}`); controlErrors.push({ id, maximum }); await save(`reference-${id}.bin`, expected);
        for (let i = 0; i < pixels; i++) {
          if (['bilinear', 'local-depth', 'low-coverage'].includes(id)) continue;
          assert.equal(result.readFloatLE(i * 16 + 12), id === 'nonfinite' ? 0 : 1, id);
          for (let c = 0; c < 3; c++) assert.equal(result.readFloatLE(i * 16 + c * 4), id === 'nonfinite' ? 0 : frames[0][i * 4 + c], id);
        }
        if (id === 'previous-reactive') upload(last[3], new Uint8Array(pixels * 4), 4);
        if (id === 'coc-tiny-sign') upload(last[1], guide);
        controls.push(id);
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], accumulatedFrames: 64, maximumError, controls, controlErrors, errors,
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual D3D12 temporal mean of retained physical full HDR samples; synthetic fixed central guides and full-frame rejection controls. Not live guide generation, motion-image acceptance, final bokeh/noise, owner lifecycle, native GPU or FPS.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; closing = true;
      for (const r of owned) try { r.destroy(); } catch (error) { cleanup.push(error); }
      let timer;
      try {
        device.destroy();
        await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Temporal device destruction deadline')), 2000); })]);
      } catch (error) { cleanup.push(error); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Temporal fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
