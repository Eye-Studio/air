import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createWebGPUOpticalTemporalOwner } from '../rhi/webgpu-optical-temporal-owner.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

const W = 16, H = 8, sha = b => createHash('sha256').update(b).digest('hex');
const rgba = (value, right = value) => Float32Array.from({ length: W * H * 4 }, (_, i) => (Math.floor(i / 4) % W < 8 ? value : right)[i % 4]);
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, data) => {
    const b = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  for (const path of ['rhi/webgpu-optical-temporal-owner.mjs', 'shaders/webgpu/optical-temporal-sparse.mjs', 'tools/optical-sparse-gpu.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), resources = [], owners = [], errors = [], records = []; let closing = false, failure;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const texture = (format = 'rgba32float', size = [W, H]) => { const t = device.createTexture({ size, format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); resources.push(t); return t; };
    const upload = (t, data, bpp = 16) => device.queue.writeTexture({ texture: t }, data, { bytesPerRow: t.width * bpp }, [t.width, t.height]);
    async function read(t, bpp) {
      const row = Math.ceil(W * bpp / 256) * 256, b = device.createBuffer({ size: row * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      try { const e = device.createCommandEncoder(); e.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [W, H]); device.queue.submit([e.finish()]);
        await b.mapAsync(GPUMapMode.READ); try { const bytes = new Uint8Array(b.getMappedRange());
          return Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(bytes.subarray(y * row, y * row + W * bpp))));
        } finally { b.unmap(); }
      } finally { b.destroy(); }
    }
    try {
      for (const guideHistory of ['owned', 'borrowed']) {
        const owner = createWebGPUOpticalTemporalOwner({ device, guideHistory, sampling: 'sparse',
          saveSource: (id, code) => save(`${guideHistory}-${id}.wgsl`, code) }); owners.push(owner);
        await owner.prepare({ enabled: true }); await owner.configure({ width: W, height: H });
        const guides = [texture(), texture()], normals = [texture('rgba16float'), texture('rgba16float')];
        const sample = texture(), motion = texture('rgba16float'), reactive = texture('rgba8unorm'), fallback = texture(), physicalDemand = texture('r32uint', [2, 1]);
        guides.forEach(t => upload(t, rgba([2, 2, 4, 1])));
        const halfNormal = new Uint16Array(W * H * 4), halfMotion = new Uint16Array(W * H * 4);
        for (let i = 0; i < W * H; i++) { halfNormal[i * 4 + 2] = 0x3c00; halfMotion[i * 4 + 2] = 0x3c00; }
        normals.forEach(t => upload(t, halfNormal, 8)); upload(motion, halfMotion, 8);
        upload(fallback, rgba([20, 24, 28, 13]));
        const poison = [NaN, NaN, NaN, NaN], a = [2, 4, 8, 7], b = [6, 10, 14, 9], c = [4, 6, 10, 11];
        const cases = [
          ['cold-empty', [0, 0], poison, poison, false, [[0, 0, 0, 0], [0, 0, 0, 0]]],
          ['left-first', [1, 0], a, poison, false, [[2, 4, 8, 1], [0, 0, 0, 0]]],
          ['hold-no-sample', [0, 0], poison, poison, false, [[2, 4, 8, 1], [0, 0, 0, 0]]],
          ['right-first', [0, 1], poison, b, false, [[2, 4, 8, 1], [6, 10, 14, 1]]],
          ['left-second', [1, 0], c, poison, false, [[3, 5, 9, 2], [6, 10, 14, 1]]],
          ['reject-left-empty', [0, 0], poison, poison, true, [[0, 0, 0, 0], [6, 10, 14, 1]]],
          ['left-restart', [1, 0], a, poison, false, [[2, 4, 8, 1], [6, 10, 14, 1]]],
          ['invalid-present', [1, 0], poison, poison, false, [[0, 0, 0, 0], [6, 10, 14, 1]]],
        ];
        for (let n = 0; n < cases.length; n++) {
          const [id, demand, left, right, reject, expected] = cases[n], data = rgba(left, right), rx = new Uint8Array(W * H * 4);
          if (reject) for (let i = 0; i < W * H; i++) if (i % W < 8) rx[i * 4] = 255;
          upload(sample, data); upload(physicalDemand, new Uint32Array(demand), 4); upload(reactive, rx, 4);
          const current = n % 2, inputs = { sample, guide: guides[current], normal: normals[current], motion, reactive, fallback, physicalDemand,
            ...(guideHistory === 'borrowed' ? { previousGuide: guides[1 - current], previousNormal: normals[1 - current] } : {}) };
          device.pushErrorScope('validation'); const e = device.createCommandEncoder();
          const ticket = owner.encode({ encoder: e, frame: { generation: n + 1, sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1, viewId: 'test' },
            inputs, supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false });
          device.queue.submit([e.finish()]); await ticket.afterSubmit(device.popErrorScope());
          const mean = await read(ticket.mean, 16), display = await read(ticket.output, 8);
          await save(`${guideHistory}-${id}-mean.bin`, mean); await save(`${guideHistory}-${id}-display.bin`, display);
          await save(`${guideHistory}-${id}-sample.bin`, data);
          for (let i = 0; i < W * H; i++) {
            const side = i % W < 8 ? 0 : 1, wanted = expected[side];
            for (let channel = 0; channel < 4; channel++) assert.equal(mean.readFloatLE(i * 16 + channel * 4), wanted[channel], `${guideHistory}/${id}/${i}/${channel}`);
            for (let channel = 0; channel < 3; channel++) assert.equal(decodeHalf(display.readUInt16LE(i * 8 + channel * 2)), wanted[3] ? wanted[channel] : [20, 24, 28][channel]);
            const presentSample = side ? right : left;
            assert.equal(decodeHalf(display.readUInt16LE(i * 8 + 6)), demand[side] && presentSample.every(Number.isFinite) ? presentSample[3] : 13);
          }
          records.push({ guideHistory, id, demand, expected, reject });
        }
        await owner.dispose(); assert.equal(owner.getStatus().retainedBytes, 0);
      }
      assert.deepEqual(errors, []); return { executionPassed: true, size: [W, H], records, errors,
        scope: 'Actual sparse temporal ownership/provenance controls; synthetic guides/radiance, not ordinary game imagery or FPS.', ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = []; for (const owner of owners) try { await owner.dispose(); } catch (e) { cleanup.push(e); }
      for (const resource of resources) try { resource.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; device.destroy(); let timer;
      try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Sparse GPU destruction deadline')), 2000); })]); }
      finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Sparse GPU cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: true, cases: result.records.length, errors: result.errors }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(e => { console.error(e); process.exitCode = 1; });
