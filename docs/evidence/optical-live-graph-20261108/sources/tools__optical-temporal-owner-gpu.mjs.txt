import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createWebGPUOpticalTemporalOwner } from '../rhi/webgpu-optical-temporal-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = b => createHash('sha256').update(b).digest('hex'), W = 96, H = 64;
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const root = new URL('../docs/evidence/optical-central-guide-normal-20261108/', import.meta.url), index = JSON.parse(await readFile(new URL('index.json', root)));
  const input = async name => {
    const p = index.artifacts[name], stored = await readFile(new URL(p.file, root)); assert.equal(sha(stored), p.storedSha256);
    const raw = p.compressed ? gunzipSync(stored) : stored; assert.equal(sha(raw), p.sha256); await save('input-' + name, raw); return raw;
  };
  const raw = await input('temporal-input-samples64.bin'), reference = await input('temporal-input-reference64-f64.bin'), metadata = JSON.parse(await input('temporal-input-report.json'));
  const guide = await input('static-hit5.bin'), normal = await input('guide-normal-far-control.bin'), motion = await input('static-hit4.bin');
  const frames = Array.from({ length: 64 }, (_, s) => {
    const image = new Float32Array(W * H * 4);
    for (const [t, [ox, oy, width, height]] of metadata.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++)
      image[((oy + y) * W + ox + x) * 4 + c] = decodeHalf(raw.readUInt16LE((t * 64 + s) * metadata.sampleBytes + y * metadata.sampleRow + x * 8 + c * 2));
    return image;
  });
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = []; let owner, failure, closing = false;
    const own = r => (owned.push(r), r);
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    try {
      owner = createWebGPUOpticalTemporalOwner({ device, maxRetainedBytes: 64 * 1024 ** 2, saveSource: (id, source) => save(`owner-${id}.wgsl`, source) });
      await owner.prepare(); assert.equal(owner.getStatus().retainedBytes, 0);
      await owner.prepare({ enabled: true }); await owner.configure({ width: W, height: H });
      const texture = format => own(device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      const inputs = Object.fromEntries([['sample', 'rgba32float'], ['guide', 'rgba32float'], ['normal', 'rgba16float'], ['motion', 'rgba16float'], ['reactive', 'rgba8unorm']].map(([id, f]) => [id, texture(f)]));
      for (const [id, data, bpp] of [['guide', guide, 16], ['normal', normal, 8], ['motion', motion, 8], ['reactive', new Uint8Array(W * H * 4), 4]])
        device.queue.writeTexture({ texture: inputs[id] }, data, { bytesPerRow: W * bpp }, [W, H]);
      const read = async (texture, bpp = 16) => {
        const row = Math.ceil(W * bpp / 256) * 256, b = own(device.createBuffer({ size: row * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
        const e = device.createCommandEncoder(); e.copyTextureToBuffer({ texture }, { buffer: b, bytesPerRow: row }, [W, H]); device.queue.submit([e.finish()]);
        await b.mapAsync(GPUMapMode.READ); try { const mapped = new Uint8Array(b.getMappedRange()); return Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(mapped.subarray(y * row, y * row + W * bpp)))); } finally { b.unmap(); }
      };
      const base = { generation: 1, viewId: 'center-eye', sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1 };
      const encode = (frame, sample = frames[0]) => {
        device.queue.writeTexture({ texture: inputs.sample }, sample, { bytesPerRow: W * 16 }, [W, H]);
        device.pushErrorScope('validation'); const encoder = device.createCommandEncoder();
        const ticket = owner.encode({ encoder, frame, inputs, supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false });
        return { ticket, encoder };
      };
      let last; const batch = [], packets = new Map();
      for (let s = 0; s < 64; s++) {
        const { ticket, encoder } = encode({ ...base, generation: s + 1 }, frames[s]);
        assert.equal(ticket.historyValid, s > 0); assert.equal(owner.getStatus().lastSubmittedGeneration, s === 0 ? -1 : s);
        if ([0, 1, 63].includes(s)) packets.set(`packet-${s + 1}.bin`, ticket.packet);
        device.queue.submit([encoder.finish()]); batch.push(ticket.afterSubmit(device.popErrorScope())); last = ticket;
        if (batch.length === 3 || s === 63) { await Promise.all(batch); batch.length = 0; }
      }
      for (const [name, packet] of packets) await save(name, packet);
      const mean = await read(last.mean); await save('owner-mean64.bin', mean);
      const display = await read(last.output, 8); await save('owner-display64.bin', display);
      let maximum = 0, minimumCount = Infinity, maximumCount = 0, maximumDisplayQuantizationUnits = 0;
      for (let i = 0; i < W * H; i++) {
        minimumCount = Math.min(minimumCount, mean.readFloatLE(i * 16 + 12));
        maximumCount = Math.max(maximumCount, mean.readFloatLE(i * 16 + 12));
        for (let c = 0; c < 3; c++) {
          const value = mean.readFloatLE(i * 16 + c * 4), shown = decodeHalf(display.readUInt16LE(i * 8 + c * 2));
          assert.ok(Number.isFinite(shown));
          const step = Math.max(2 ** -24, 2 ** (Math.floor(Math.log2(Math.max(Math.abs(value), 2 ** -24))) - 10));
          maximumDisplayQuantizationUnits = Math.max(maximumDisplayQuantizationUnits, Math.abs(value - shown) / step);
          maximum = Math.max(maximum, Math.abs(value - reference.readDoubleLE((i * 4 + c) * 8)));
        }
        assert.equal(decodeHalf(display.readUInt16LE(i * 8 + 6)), frames[63][i * 4 + 3]);
      }
      assert.ok(maximum < .0001 && minimumCount >= 64 - 2 ** -17 && maximumCount <= 64 && maximumDisplayQuantizationUnits <= 1);
      const transitions = [];
      let frame = { ...base, generation: 64 };
      for (const [id, patch] of [['optics', { opticsEpoch: 2 }], ['scene', { sceneEpoch: 2 }], ['transport', { transportEpoch: 2 }], ['origin', { originEpoch: 2 }], ['view', { viewId: 'other-eye' }], ['gap', { generation: 72 }]]) {
        frame = { ...frame, generation: frame.generation + 1, ...patch };
        const { ticket, encoder } = encode(frame); assert.equal(ticket.historyValid, false); device.queue.submit([encoder.finish()]); await ticket.afterSubmit(device.popErrorScope());
        const b = await read(ticket.mean); await save(`cut-${id}.bin`, b);
        for (let i = 0; i < W * H; i++) { assert.equal(b.readFloatLE(i * 16 + 12), 1); for (let c = 0; c < 3; c++) assert.equal(b.readFloatLE(i * 16 + c * 4), frames[0][i * 4 + c]); }
        transitions.push({ id, generation: frame.generation });
      }
      frame = { ...frame, generation: frame.generation + 1 };
      const discarded = encode(frame); discarded.ticket.discard(); assert.equal(await device.popErrorScope(), null);
      assert.throws(() => owner.encode({ encoder: device.createCommandEncoder(), frame: { ...frame, generation: 1 }, inputs, supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false }), /generations/);
      const retried = encode(frame); assert.equal(retried.ticket.historyValid, false); device.queue.submit([retried.encoder.finish()]); await retried.ticket.afterSubmit(device.popErrorScope());
      await assert.rejects(owner.configure({ width: 4096, height: 4096 }), /budget/);
      const beforeOff = owner.getStatus(); assert.equal(beforeOff.retainedBytes, W * H * 96 + 3 * 32); await owner.prepare({ enabled: false }); assert.equal(owner.getStatus().retainedBytes, 0);
      await owner.dispose(); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], frames: 64, maximum, minimumCount, maximumCount, maximumDisplayQuantizationUnits, transitions, uniformSlots: 3, staleAfterDiscardRejected: true, beforeOff,
        afterDispose: owner.getStatus(), errors, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual owner dispatch/submission/epoch cuts using retained physical HDR and captured central guides, bounded resource release. Not live transport/moving image/reactive support generation, native GPU or FPS acceptance.' };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = []; if (owner) try { await owner.dispose(); } catch (e) { cleanup.push(e); }
      for (const r of owned) try { r.destroy(); } catch (e) { cleanup.push(e); } closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Temporal owner fixture loss deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Owner fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(e => { console.error(e); process.exitCode = 1; });
