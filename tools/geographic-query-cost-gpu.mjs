import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticMeshQueryPass } from '../rhi/static-mesh-query-pass.mjs';
import { buildGeographicMeshQueryFixture } from './helpers/geographic-mesh-query-fixture.mjs';
import { createGeographicRasterCamera } from './helpers/geographic-raster-camera.mjs';
import { RAY_ALIGNED_TRIANGLE_CANDIDATE as triangleSource } from './helpers/ray-aligned-triangle-candidate.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

export async function run([dawn, output]) {
  await mkdir(output);
  const fixture = await buildGeographicMeshQueryFixture(await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const camera = await createGeographicRasterCamera(fixture.frame), count = camera.size ** 2;
  const batches = 16, warm = 4, samples = 12, records = [];
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] }), resources = [], errors = [];
    const own = r => (resources.push(r), r);
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    const timer = setTimeout(() => device.destroy(), 60000); let owner, pending;
    try {
      owner = await createStaticMeshQueryPass(device, { packet: fixture.packet, triangleSource, maxRays: count, maxNodeVisits: 1024, maxBatches: batches });
      const buffer = (size, usage) => own(device.createBuffer({ size, usage }));
      const rays = buffer(camera.rays.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const result = buffer((count + 3) * 64, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
      const resultRead = buffer(result.size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const timestamps = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const resolve = buffer(16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
      const read = buffer(16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const mapped = async b => { await b.mapAsync(GPUMapMode.READ); try { return Buffer.from(b.getMappedRange().slice(0)); } finally { b.unmap(); } };
      for (const cohort of ['hits', 'mixed', 'misses']) {
        const input = camera.rays.slice();
        for (let i = 0; i < count; i++) if (cohort === 'misses' || cohort === 'mixed' && i % 2)
          for (let k = 4; k < 7; k++) input[i * 8 + k] *= -1;
        device.queue.writeBuffer(rays, 0, input);
        for (const anyHit of [false, true]) {
          device.queue.writeBuffer(result, 0, new Uint32Array(result.size / 4).fill(0xdeadbeef));
          const rawTimes = [];
          for (let sample = -warm; sample < samples; sample++) {
            owner.beginFrame(); const encoder = device.createCommandEncoder(); pending = encoder;
            // Empty marker passes bracket ALL query dispatches and their GPU
            // scheduling overhead, not JS encoding, uploads or timestamp resolve.
            const begin = encoder.beginComputePass({ timestampWrites: { querySet: timestamps, beginningOfPassWriteIndex: 0 } }); begin.end();
            for (let b = 0; b < batches; b++) owner.encode(encoder, { rays, results: result, count, anyHit });
            const end = encoder.beginComputePass({ timestampWrites: { querySet: timestamps, endOfPassWriteIndex: 1 } }); end.end();
            encoder.resolveQuerySet(timestamps, 0, 2, resolve, 0); encoder.copyBufferToBuffer(resolve, 0, read, 0, 16);
            device.queue.submit([encoder.finish()]); owner.afterSubmit(encoder); pending = null;
            const bytes = await mapped(read), start = bytes.readBigUInt64LE(0), finish = bytes.readBigUInt64LE(8);
            assert.ok(finish >= start);
            if (sample >= 0) rawTimes.push({ begin: start.toString(), end: finish.toString(), milliseconds: Number(finish - start) / 1e6 });
          }
          const encoder = device.createCommandEncoder(); encoder.copyBufferToBuffer(result, 0, resultRead, 0, result.size); device.queue.submit([encoder.finish()]);
          const bytes = await mapped(resultRead); let hits = 0, misses = 0;
          for (let i = 0; i < count; i++) {
            const shouldHit = cohort === 'hits' || cohort === 'mixed' && i % 2 === 0;
            assert.equal(bytes.readFloatLE(i * 64 + 44), shouldHit ? 1 : 0); assert.equal(bytes.readUInt32LE(i * 64 + 60), 1);
            if (shouldHit) hits++; else misses++;
          }
          for (let p = count * 64; p < bytes.length; p += 4) assert.equal(bytes.readUInt32LE(p), 0xdeadbeef);
          await writeFile(join(output, `${cohort}-${anyHit ? 'any' : 'nearest'}.bin`), bytes);
          const sorted = rawTimes.map(t => t.milliseconds).sort((a, b) => a - b);
          records.push({ cohort, anyHit, count, batches, warm, samples, hits, misses, medianMilliseconds: (sorted[5] + sorted[6]) / 2, rawTimes });
        }
      }
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
      return { adapter: adapter.info.description, records, errors, scenePerformanceAccepted: false,
        scope: 'Instrumented standalone GPU interval for 16 repeated coherent 4225-ray batches over one 512-triangle tile; includes marker/pass scheduling overhead. Not full-world visibility, actual atmosphere rays, FPS or cold pipeline compilation.' };
    } finally {
      if (pending) owner?.discard(pending); await device.queue.onSubmittedWorkDone().catch(() => {});
      await owner?.dispose(); for (const r of resources.reverse()) r.destroy(); device.destroy(); clearTimeout(timer);
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2)); return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r.records.map(({ rawTimes, ...rest }) => rest)))).catch(e => { console.error(e); process.exitCode = 1; });
