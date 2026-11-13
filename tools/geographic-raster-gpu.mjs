import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRigidPrimaryPass } from '../rhi/rigid-primary-pass.mjs';
import { buildGeographicMeshQueryFixture } from './helpers/geographic-mesh-query-fixture.mjs';
import { createGeographicRasterCamera } from './helpers/geographic-raster-camera.mjs';
import { bruteStaticMesh } from './static-mesh-query-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

export async function run([dawn, output]) {
  await mkdir(output);
  const fixture = await buildGeographicMeshQueryFixture(await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const camera = await createGeographicRasterCamera(fixture.frame), { size, rays } = camera;
  const expected = Array.from({ length: size * size }, (_, i) => bruteStaticMesh(fixture.packet, Array.from(rays.subarray(i * 8, i * 8 + 8))));
  assert.ok(expected.every(r => r && r.t > 0), 'Entire authored viewport must intersect tile');
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = [];
    const own = r => (owned.push(r), r);
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    let owner;
    const timer = setTimeout(() => device.destroy(), 30000);
    try {
      owner = await createRigidPrimaryPass(device);
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const texture = format => own(device.createTexture({ size: [size, size], format, usage }));
      const hit = texture('rgba32float'), albedo = texture('rgba16float'), material = texture('rgba16float'), world = texture('rgba32float');
      const depth = own(device.createTexture({ size: [size, size], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT }));
      const map = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: map }, new Uint8Array([128, 128, 128, 255]), { bytesPerRow: 4 }, [1, 1]);
      const mesh = owner.upload(fixture.renderMeshes[0], map.createView(), device.createSampler());
      const baseline = new Float32Array(size * size * 4);
      for (let i = 0; i < size * size; i++) baseline[i * 4 + 3] = -1;
      device.queue.writeTexture({ texture: world }, baseline, { bytesPerRow: size * 16 }, [size, size]);
      const records = [];
      for (const shift of [0, 1]) {
        device.queue.writeTexture({ texture: hit }, baseline, { bytesPerRow: size * 16 }, [size, size]);
        const frame = camera.uniforms.slice();
        for (let k = 0; k < 3; k++) frame[28 + k] += shift * fixture.frame.axes[1][k];
        owner.beginFrame(); const encoder = device.createCommandEncoder();
        owner.encode(encoder, mesh, { frame, viewport: { x: 0, y: 0, width: size, height: size },
          hitView: hit.createView(), albedoView: albedo.createView(), materialView: material.createView(),
          sceneHitView: world.createView(), depthView: depth.createView(), clearDepth: true,
          primaryMaterial: { roughness: .8, reflectivity: .04, emission: 0 } });
        const bytesPerRow = Math.ceil(size * 16 / 256) * 256;
        const buffer = own(device.createBuffer({ size: bytesPerRow * size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        encoder.copyTextureToBuffer({ texture: hit }, { buffer, bytesPerRow }, [size, size]);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const bytes = Buffer.from(buffer.getMappedRange().slice(0)); buffer.unmap();
        await writeFile(join(output, `shift-${shift}-hit.bin`), bytes, { flag: 'wx' });
        let maxError = 0, minError = Infinity;
        for (let i = 0; i < expected.length; i++) {
          const distance = bytes.readFloatLE(Math.floor(i / size) * bytesPerRow + i % size * 16 + 12);
          assert.ok(distance > 0, `Raster miss ${i}`);
          const error = Math.abs(distance - expected[i].t);
          maxError = Math.max(maxError, error); minError = Math.min(minError, error);
        }
        if (!shift) assert.ok(maxError < .002, `Raster/triangle metric mismatch ${maxError}`);
        else assert.ok(minError > .5, 'Negative control must detect displaced raster surface');
        records.push({ shiftMeters: shift, pixels: expected.length, minErrorMeters: minError, maxErrorMeters: maxError });
      }
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
      return { adapter: adapter.info.description, records, source: fixture.metadata, scope: 'Actual raster versus CPU brute triangle oracle, not GPU BVH, canonical v4, scene integration or FPS acceptance.' };
    } finally {
      await device.queue.onSubmittedWorkDone().catch(() => {});
      owner?.dispose(); for (const r of owned.reverse()) r.destroy(); device.destroy(); clearTimeout(timer);
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
