import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { preparePlanetOverviewLod } from '../engine/world/planet-overview-lod.mjs';
import { selectGeometryScreenLod } from '../engine/render/geometry-screen-lod.mjs';
import { createRigidPrimaryPass } from '../rhi/rigid-primary-pass.mjs';
import { encodePrimarySurfaceBatch } from '../rhi/primary-surface-batch.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

export async function run([dawn, output, route = 'direct']) {
  assert.ok(['direct', 'batch'].includes(route), 'Explicit primary encoding route');
  await mkdir(output);
  const size = 512, scope = { window: {} };
  for (const file of ['world', 'character/math'])
    vm.runInNewContext(await readFile(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), scope);
  const relief = decodeGlobalRelief(await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const overview = preparePlanetOverviewLod({ world: scope.window.EngineWorld, relief, radius: 6371000 });
  const photo = await readFile(new URL('../assets/earth_blue_marble_8192.jpg', import.meta.url));
  const decoded = jpeg.decode(photo, { useTArray: true, maxResolutionInMP: 40, maxMemoryUsageInMB: 512 });
  assert.equal(decoded.width, 8192); assert.equal(decoded.height, 4096);
  const tw = 1024, th = 512, atlas = new Uint8Array(tw * th * 4);
  const linear = Array.from({ length: 256 }, (_, i) => i / 255 <= .04045 ? i / 255 / 12.92 : ((i / 255 + .055) / 1.055) ** 2.4);
  const srgb = x => Math.round(255 * (x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055));
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const sum = [0, 0, 0];
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
      const p = ((y * 8 + j) * decoded.width + x * 8 + i) * 4;
      for (let k = 0; k < 3; k++) sum[k] += linear[decoded.data[p + k]];
    }
    for (let k = 0; k < 3; k++) atlas[(y * tw + x) * 4 + k] = srgb(sum[k] / 64);
    atlas[(y * tw + x) * 4 + 3] = 255;
  }
  const frame = new Float32Array(104), xyz = a => ({ x: a[0], y: a[1], z: a[2] });
  scope.window.EngineCharacterMath.mat4ViewProjRayMatch(frame, xyz([1, 0, 0]), xyz([0, 1, 0]), xyz([0, 0, -1]), 8, 1, 1, 350000, 410000);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  frame.set(identity, 16); frame[30] = -384400; frame.set(identity, 32);
  frame.set(frame.slice(0, 16), 64); frame.set(frame.slice(16, 32), 80);
  const lod = selectGeometryScreenLod({ cameraBounds: { center: [0, 0, 384400000], radiusMeters: overview.boundingRadiusMeters },
    projection: { width: size, height: size, scaleX: frame[0], scaleY: frame[5], nearMeters: 350000000 },
    levels: [overview.level], referenceSource: relief });
  assert.equal(lod.selectedId, 'planet-overview', 'Actual camera must admit the base-only geometric LOD');
  await writeFile(join(output, 'frame.bin'), Buffer.from(frame.buffer));
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = []; let owner;
    const own = r => (owned.push(r), r); device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    const timer = setTimeout(() => device.destroy(), 30000);
    try {
      owner = await createRigidPrimaryPass(device, { frontFace: 'ccw', metersPerUnit: 1000 });
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const texture = format => own(device.createTexture({ size: [size, size], format, usage }));
      const hit = texture('rgba32float'), color = texture('rgba16float'), material = texture('rgba16float'), world = texture('rgba32float');
      const depth = own(device.createTexture({ size: [size, size], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT }));
      const map = own(device.createTexture({ size: [tw, th], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: map }, atlas, { bytesPerRow: tw * 4 }, [tw, th]);
      const mesh = owner.upload(overview.mesh, map.createView(), device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat' }));
      const baseline = new Float32Array(size * size * 4); for (let i = 0; i < size * size; i++) baseline[i * 4 + 3] = -1;
      const records = [];
      for (const occlusion of [false, true]) {
        device.queue.writeTexture({ texture: hit }, baseline, { bytesPerRow: size * 16 }, [size, size]);
        device.queue.writeTexture({ texture: color }, new Uint16Array(size * size * 4), { bytesPerRow: size * 8 }, [size, size]);
        const previous = baseline.slice();
        if (occlusion) for (let y = 246; y < 266; y++) for (let x = 246; x < 266; x++) previous[(y * size + x) * 4 + 3] = 1e6;
        device.queue.writeTexture({ texture: world }, previous, { bytesPerRow: size * 16 }, [size, size]);
        owner.beginFrame(); const encoder = device.createCommandEncoder();
        const inputs = { encoder, viewport: { x: 0, y: 0, width: size, height: size },
          albedoView: color.createView(), hitView: hit.createView(), materialView: material.createView(), sceneHitView: world.createView(),
          depthView: depth.createView() };
        const surfaceMaterial = { roughness: 1, reflectivity: .04, emission: 0 };
        if (route === 'batch') encodePrimarySurfaceBatch(owner, [{ mesh, frame, material: surfaceMaterial }], inputs);
        else owner.encode(encoder, mesh, { ...inputs, frame, clearDepth: true, primaryMaterial: surfaceMaterial });
        const copies = [hit, color].map((texture, i) => {
          const row = size * (i === 0 ? 16 : 8), buffer = own(device.createBuffer({ size: row * size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [size, size]); return buffer;
        });
        device.queue.submit([encoder.finish()]); const raw = [];
        for (const buffer of copies) { await buffer.mapAsync(GPUMapMode.READ); raw.push(Buffer.from(buffer.getMappedRange().slice(0))); buffer.unmap(); }
        const name = occlusion ? 'occluded' : 'clear';
        await writeFile(join(output, name + '-hit.bin'), raw[0]); await writeFile(join(output, name + '-albedo.bin'), raw[1]);
        const image = new PNG({ width: size, height: size }); let covered = 0, minDepth = Infinity, maxDepth = 0;
        for (let i = 0; i < size * size; i++) {
          const distance = raw[0].readFloatLE(i * 16 + 12);
          if (distance > 0) { covered++; minDepth = Math.min(minDepth, distance); maxDepth = Math.max(maxDepth, distance); }
          for (let k = 0; k < 3; k++) image.data[i * 4 + k] = distance > 0 ? srgb(decodeHalf(raw[1].readUInt16LE(i * 8 + k * 2))) : 0;
          image.data[i * 4 + 3] = 255;
        }
        assert.ok(covered > 30000 && covered < 70000); assert.ok(minDepth > 3e8 && maxDepth < 4e8, 'Depth remains METRES, not kilometre numeric units');
        if (occlusion) assert.equal(raw[0].readFloatLE((256 * size + 256) * 16 + 12), -1, 'One-million-METRE blocker occludes distant planet');
        else assert.ok(raw[0].readFloatLE((256 * size + 256) * 16 + 12) > 3e8);
        await writeFile(join(output, name + '.png'), PNG.sync.write(image)); records.push({ occlusion, covered, minDepthMeters: minDepth, maxDepthMeters: maxDepth });
      }
      assert.equal(records[0].covered - records[1].covered, 400);
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
      return { route, records, errors, photoSHA256: createHash('sha256').update(photo).digest('hex'), metersPerUnit: 1000,
        lod, geometryErrorBoundMeters: overview.level.errorBoundMeters,
        scope: 'Actual unlit primary material raster of far planet with photo atlas and metric-depth occlusion. Not game lighting/atmosphere, full frame/FPS or production activation.' };
    } finally { await device.queue.onSubmittedWorkDone().catch(() => {}); owner?.dispose(); for (const r of owned.reverse()) r.destroy(); device.destroy(); clearTimeout(timer); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2)); return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
