import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { scene, renderReference } from './dof-occlusion-reference.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function half(value) {
  assert.ok(Number.isFinite(value) && value >= 0 && value <= 65504);
  let lo = 0, hi = 0x7bff;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (decodeHalf(m) < value) lo = m + 1; else hi = m; }
  if (!lo) return 0;
  const a = value - decodeHalf(lo - 1), b = decodeHalf(lo) - value;
  return a < b || (a === b && (lo & 1)) ? lo - 1 : lo;
}

export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  await mkdir(output);
  const pins = {}, save = async (name, bytes) => {
    await writeFile(join(output, name), bytes, { flag: 'wx' });
    pins[name] = { sha256: sha(bytes), bytes: bytes.byteLength ?? Buffer.byteLength(bytes) };
  };
  const { sharp, depth, reference, objects } = renderReference({ samples: 1024 });
  const coarseReference = renderReference({ samples: 256 }).reference;
  let convergenceSum = 0, convergenceMaximum = 0;
  for (let i = 0; i < reference.length; i++) if (i % 4 !== 3) {
    const d = Math.abs(reference[i] - coarseReference[i]);
    convergenceSum += d; convergenceMaximum = Math.max(convergenceMaximum, d);
  }
  const convergence = { samples: [256, 1024], meanAbsolute: convergenceSum / (scene.width * scene.height * 3),
    maximumAbsolute: convergenceMaximum, meanBound: .0025, maximumBound: .04 };
  assert.ok(convergence.meanAbsolute < convergence.meanBound && convergence.maximumAbsolute < convergence.maximumBound,
    'Finite aperture oracle is not converged enough for this diagnostic');
  for (let id = -1; id <= scene.spheres.length; id++)
    assert.ok(objects.includes(id), `Fixture must expose object ${id}`);
  const colors = Uint16Array.from(sharp, half), referenceWords = Uint16Array.from(reference, half);
  await save('sharp.bin', colors); await save('depth.bin', depth);
  await save('reference.bin', referenceWords); await save('objects.bin', objects);
  await save('reference-f32.bin', reference); await save('reference-256-f32.bin', coarseReference);
  await save('oracle.mjs.txt', await readFile(new URL('./dof-occlusion-reference.mjs', import.meta.url)));
  await save('owner.mjs.txt', await readFile(new URL('../rhi/webgpu-dof-owner.mjs', import.meta.url)));
  const { ray } = await loadRayTransport('glass');
  const factories = { prefilter: ray.createRayDofCoherentPrefilterWGSL, reduce: ray.createRayDofCoherentReduceWGSL,
    gather: ray.createRayDofSplitGatherWGSL, coarseGather: ray.createRayDofSplitCoarseGatherWGSL,
    reconstruct: ray.createRayDofSplitReconstructWGSL, composite: ray.createRayDofCompositeWGSL };
  for (const [name, factory] of Object.entries(factories)) await save(`${name}.wgsl`, factory());
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), resources = [], errors = []; let owner, closing = false, primaryFailure;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const { width: w, height: h } = scene, row = w * 8;
      const texture = (format, usage) => {
        const t = device.createTexture({ size: [w, h], format, usage }); resources.push(t); return t;
      };
      const color = texture('rgba16float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      const z = texture('rgba32float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST);
      const target = texture('rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST);
      const read = device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); resources.push(read);
      device.queue.writeTexture({ texture: color }, colors, { bytesPerRow: row }, [w, h]);
      device.queue.writeTexture({ texture: z }, depth, { bytesPerRow: w * 16 }, [w, h]);
      owner = createWebGPUDofOwner({ device, shaderFactories: factories, coherent: true, split: true });
      await owner.prepare({ enabled: true });
      const records = [], results = [];
      for (const apertureDiameter of [0, scene.apertureDiameter]) {
        device.queue.writeTexture({ texture: target }, new Uint16Array(w * h * 4).fill(0x7e00), { bytesPerRow: row }, [w, h]);
        const encoder = device.createCommandEncoder(); owner.beginFrame();
        assert.equal(owner.encodeView({ enabled: true, key: 'mono', encoder, depth: z, color, target,
          inputRect: [0, 0, w, h], mode: 3, apertureDiameter, focusDistance: scene.focusDistance, fovScale: scene.fovScale }), true);
        encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: row }, [w, h]);
        device.queue.submit([encoder.finish()]); owner.afterSubmit();
        await read.mapAsync(GPUMapMode.READ); const bytes = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
        const words = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
        const values = Float32Array.from(words, decodeHalf);
        assert.ok(values.every(Number.isFinite));
        for (let i = 3; i < words.length; i += 4) assert.equal(words[i], colors[i]);
        if (!apertureDiameter) assert.deepEqual(Buffer.from(colors.buffer), bytes, 'Zero aperture must be exactly sharp');
        const name = apertureDiameter ? 'split' : 'off'; await save(name + '.bin', bytes); results.push(values);
        const region = Array.from({ length: scene.spheres.length + 2 }, () => ({ count: 0, sum: 0, maximum: 0 }));
        for (let p = 0; p < w * h; p++) for (let c = 0; c < 3; c++) {
          const r = region[objects[p] + 1], d = Math.abs(values[p * 4 + c] - reference[p * 4 + c]);
          r.count++; r.sum += d; r.maximum = Math.max(r.maximum, d);
        }
        records.push({ name, finite: true, alphaExact: true, region: region.map((r, i) => ({ object: i - 1,
          components: r.count, meanAbsolute: r.count ? r.sum / r.count : 0, maximumAbsolute: r.maximum })) });
      }
      const image = new PNG({ width: w * 3, height: h });
      for (const [panel, values] of [results[0], results[1], reference].entries())
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4, q = (y * image.width + panel * w + x) * 4;
          for (let c = 0; c < 3; c++) image.data[q + c] = Math.round(255 * Math.pow(values[p + c] / (1 + values[p + c]), 1 / 2.2));
          image.data[q + 3] = 255;
        }
      await save('sharp-split-reference.png', PNG.sync.write(image));
      await owner.dispose(); assert.equal(owner.getStatus().retainedBytes, 0);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, qualityAccepted: false, adapter: adapter.info.description,
        scene, samples: 1024, convergence, records, errors, scope: 'Finite geometric thin-lens visibility diagnostic, not ordinary game/FPS or quality admission' };
    } catch (error) {
      primaryFailure = error; throw error;
    } finally {
      const cleanup = [];
      try { await owner?.dispose(); } catch (error) { cleanup.push(error); }
      for (const resource of resources) try { resource.destroy(); } catch (error) { cleanup.push(error); }
      closing = true;
      try { device.destroy(); } catch (error) { cleanup.push(error); }
      if (cleanup.length) throw new AggregateError(primaryFailure ? [primaryFailure, ...cleanup] : cleanup, 'DOF diagnostic cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: report.executionPassed, qualityAccepted: report.qualityAccepted, records: report.records }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
