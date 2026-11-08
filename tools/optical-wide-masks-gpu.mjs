import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { prepareOpticalReactivePipelines, encodeOpticalReactiveSupport } from '../rhi/webgpu-optical-reactive.mjs';
import { planOpticalDilation } from '../engine/render/optical-dilation-plan.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
const W = 960, H = 544, N = W * H, WORDS = 120 * 68;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false;
    const own = resource => (owned.push(resource), resource), texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: data.byteLength, usage })); device.queue.writeBuffer(b, 0, data); return b; };
    device.addEventListener('uncapturederror', event => errors.push(event.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    try {
      device.pushErrorScope('validation');
      const bank = await prepareOpticalReactivePipelines({ device, h: await loadRayTransport('glass'), dilation: 'steps', saveSource: (name, code) => save(`${name}.wgsl`, code) });
      const inputs = { guide: texture('rgba32float'), material: texture('rgba16float'), motion: texture('rgba16float'), normal: texture('rgba16float'), previousGuide: texture('rgba32float'), previousNormal: texture('rgba16float') };
      const masks = Array.from({ length: 3 }, () => texture('rgba8unorm'));
      const guide = Float32Array.from({ length: N * 4 }, (_, i) => [4, 4, 0, 2][i % 4]);
      const material = new Uint16Array(N * 4), motion = Uint16Array.from({ length: N * 4 }, (_, i) => i % 4 === 2 ? 0x3c00 : 0);
      const normal = Uint16Array.from({ length: N * 4 }, (_, i) => i % 4 === 1 ? 0x3c00 : 0);
      for (const [name, data, bpp] of [['guide', guide, 16], ['previousGuide', guide, 16], ['material', material, 8], ['motion', motion, 8], ['previousNormal', normal, 8]])
        device.queue.writeTexture({ texture: inputs[name] }, data, { bytesPerRow: W * bpp }, [W, H]);
      const cases = [
        { id: 'empty-wide', radii: [959, 543], points: [] },
        { id: 'corner-wide', radii: [532, 532], points: [[0, 0]] },
        { id: 'middle-asymmetric', radii: [385, 17], points: [[480, 272]] },
        { id: 'last-row', radii: [959, 0], points: [[959, 543]] },
        { id: 'first-column', radii: [0, 543], points: [[0, 0]] },
        { id: 'tiles-only', radii: [532, 532], points: [], tiles: [[2, 2]] },
        { id: 'zero-radius', radii: [0, 0], points: [[480, 272]], tiles: [[0, 0]] },
        { id: 'overlap-and-tile', radii: [193, 67], points: [[15, 15], [500, 260], [959, 543]], tiles: [[80, 1]] },
        { id: 'cold-full', radii: [0, 0], points: [], full: true },
      ], records = [];
      for (const config of cases) {
        const data = normal.slice(), tiles = new Uint32Array(WORDS);
        for (const [x, y] of config.points) data[(y * W + x) * 4 + 3] = 0x3c00;
        for (const [x, y] of config.tiles ?? []) tiles[y * 120 + x] = 1;
        device.queue.writeTexture({ texture: inputs.normal }, data, { bytesPerRow: W * 8 }, [W, H]);
        const frame = new Uint8Array(new Uint32Array([0, 0, W, H, ...config.radii, config.full ? 17 : 16, WORDS]).buffer);
        const ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
        const frameBuffer = buffer(frame, ub), tileBuffer = buffer(tiles, storage);
        const steps = config.full ? [] : planOpticalDilation({ width: W, height: H, radiusX: config.radii[0], radiusY: config.radii[1] });
        const stepBuffers = steps.map(([dx, dy]) => { const data = frame.slice(); new Uint32Array(data.buffer).set([dx, dy], 4); return buffer(data, ub); });
        const e = device.createCommandEncoder(), result = encodeOpticalReactiveSupport({ device, encoder: e, bank, plan: { frameBytes: frame }, inputs, masks, frameBuffer, tileBuffer, stepBuffers });
        const readback = own(device.createBuffer({ size: N * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        e.copyTextureToBuffer({ texture: result }, { buffer: readback, bytesPerRow: W * 4 }, [W, H]);
        device.queue.submit([e.finish()]); await readback.mapAsync(GPUMapMode.READ); let raw;
        try { raw = Buffer.from(new Uint8Array(readback.getMappedRange())); } finally { readback.unmap(); }
        let count = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const expected = config.full || config.points.some(([px, py]) => Math.abs(x - px) <= config.radii[0] && Math.abs(y - py) <= config.radii[1]) || tiles[Math.floor(y / 8) * 120 + Math.floor(x / 8)] !== 0;
          assert.equal(raw[(y * W + x) * 4], expected ? 255 : 0, `${config.id}:${x},${y}`);
          assert.equal(raw[(y * W + x) * 4 + 3], 0); count += expected;
        }
        await save(`${config.id}-mask.bin`, raw); await save(`${config.id}-frame.bin`, frame); await save(`${config.id}-tiles.bin`, tiles);
        records.push({ ...config, steps, pixels: count });
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], records, errors, ordinaryAccepted: false, qualityAccepted: false,
        scope: 'Actual wide binary support masks vs independent rectangle-union reference, not scene lighting, bokeh convergence, native execution or FPS.' };
    } finally {
      owned.forEach(resource => resource.destroy()); closing = true; device.destroy(); await device.lost;
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: report.executionPassed, size: report.size, records: report.records.map(r => ({ id: r.id, pixels: r.pixels, steps: r.steps.length })), errors: report.errors }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).catch(error => { console.error(error?.stack ?? error?.message ?? String(error)); process.exitCode = 1; });
