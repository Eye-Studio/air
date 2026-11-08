import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { loadCharacterVisibilityPose, characterVisibilityRays, bruteCharacterRay } from './helpers/character-visibility-reference.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { runCharacterOpticalPrimary } from './helpers/character-optical-primary-fixture.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const poses = [], rays = characterVisibilityRays(); await save('rays.bin', rays);
  for (const [i, seconds] of [0, .4].entries()) {
    const pose = await loadCharacterVisibilityPose(seconds), expected = new Float64Array(rays.length / 8 * 4);
    for (let r = 0; r < rays.length / 8; r++) {
      const hit = bruteCharacterRay(pose, rays.subarray(r * 8, r * 8 + 3), rays.subarray(r * 8 + 4, r * 8 + 7));
      expected.set([hit.distance, ...hit.uv, hit.triangle], r * 4);
    }
    await save(`pose${i}-packet.bin`, pose.packet.data); await save(`pose${i}-positions.bin`, pose.positions);
    await save(`pose${i}-expected-f64.bin`, expected);
    if (i === 0) { await save('indices.bin', pose.indices); await save('uv.bin', pose.uvs); }
    poses.push({ ...pose, expected });
  }
  assert.notDeepEqual(poses[0].packet.data, poses[1].packet.data, 'Animation poses must update the actual mesh');
  const h = withCharacterBvhVisibility(await loadRayTransport('glass'));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
    primarySkyDeferred: false, lineLighting: false };
  const source = h.manifest.buildRayPassWGSL(h.ray, 'trace', params);
  const code = h.window.EngineWgslModuleSelector.selectStageModuleSource(source + `
struct QaCharacterRay { origin: vec4f, direction: vec4f }
struct QaCharacterHit { tuv:vec4f, normalReflect:vec4f, colorRough:vec4f }
@group(1) @binding(0) var<storage,read> qaCharacterRays:array<QaCharacterRay>;
@group(1) @binding(1) var<storage,read_write> qaCharacterHits:array<QaCharacterHit>;
@compute @workgroup_size(64)
fn characterVisibilityMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=arrayLength(&qaCharacterRays)||gid.x>=arrayLength(&qaCharacterHits)){return;}
  let ray=qaCharacterRays[gid.x];
  let hit=traceCharacter(ray.origin.xyz,ray.direction.xyz);
  qaCharacterHits[gid.x].tuv=vec4f(hit.t,hit.uv,hit.isCharacter);
  qaCharacterHits[gid.x].normalReflect=vec4f(hit.normal,hit.reflectivity);
  qaCharacterHits[gid.x].colorRough=vec4f(hit.color,hit.roughness);
}
`, 'characterVisibilityMain');
  await save('character-visibility.wgsl', code);
  const texturePolicy = JSON.parse(await readFile(new URL('../engine/character/material-textures.json', import.meta.url), 'utf8'));
  const textureInputs = [];
  for (const [binding, role] of [[8, 'color'], [9, 'normal'], [11, 'roughness']]) {
    const bytes = await readFile(new URL('../assets/character/textures/' + texturePolicy[role], import.meta.url));
    await save(`texture-${role}.png`, bytes); textureInputs.push({ binding, role, png: PNG.sync.read(bytes) });
  }
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter); const device = await adapter.requestDevice();
    const resources = [], own = r => { resources.push(r); return r; }, errors = []; let closing = false, failure;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); }); device.pushErrorScope('validation');
    const buffer = (data, usage) => {
      const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
    };
    try {
      const module = device.createShaderModule({ code });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'characterVisibilityMain' } });
      const textures = [];
      for (const { binding, role, png } of textureInputs) {
        const t = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        const data = Buffer.alloc(png.data.length);
        for (let y = 0; y < png.height; y++) png.data.copy(data, y * png.width * 4,
          (texturePolicy.flipY ? png.height - 1 - y : y) * png.width * 4, (texturePolicy.flipY ? png.height - y : y + 1) * png.width * 4);
        device.queue.writeTexture({ texture: t }, data, { bytesPerRow: png.width * 4 }, [png.width, png.height]);
        textures.push({ binding, resource: t.createView() }); assert.ok(['color', 'normal', 'roughness'].includes(role));
      }
      const rayBuffer = buffer(rays, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const size = rays.length / 8 * 48, result = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      const group1 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [
        { binding: 0, resource: { buffer: rayBuffer } }, { binding: 1, resource: { buffer: result } },
      ] });
      const receipts = [];
      for (const [i, pose] of poses.entries()) {
        const uniform = new Float32Array(128); uniform[98] = -pose.packet.nodeCount; uniform[99] = pose.packet.triangleOffset;
        await save(`pose${i}-uniform.bin`, uniform);
        const sceneUniform = buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        const packet = buffer(pose.packet.data, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
        const group0 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: sceneUniform } }, { binding: 2, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
          { binding: 7, resource: { buffer: packet } }, ...textures,
        ] });
        const dispatch = async name => {
          device.queue.writeBuffer(result, 0, new Uint32Array(size / 4).fill(0x7fc0a111));
          const rb = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ), encoder = device.createCommandEncoder();
          const p = encoder.beginComputePass(); try { p.setPipeline(pipeline); p.setBindGroup(0, group0); p.setBindGroup(1, group1); p.dispatchWorkgroups(Math.ceil(rays.length / 8 / 64)); } finally { p.end(); }
          encoder.copyBufferToBuffer(result, 0, rb, 0, size); device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ); let raw;
          try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
          await save(name, raw); return raw;
        };
        const actual = await dispatch(`pose${i}-actual.bin`); let hits = 0, maximumDistanceError = 0, maximumUvError = 0;
        for (let r = 0; r < rays.length / 8; r++) {
          const t = actual.readFloatLE(r * 48), expected = pose.expected[r * 4];
          assert.equal(t > 0, expected > 0, `pose${i} ray${r} silhouette`);
          if (expected < 0) { assert.equal(actual.readFloatLE(r * 48 + 12), 0); continue; }
          hits++; assert.equal(actual.readFloatLE(r * 48 + 12), 1);
          maximumDistanceError = Math.max(maximumDistanceError, Math.abs(t - expected));
          for (let c = 0; c < 2; c++) maximumUvError = Math.max(maximumUvError, Math.abs(actual.readFloatLE(r * 48 + 4 + c * 4) - pose.expected[r * 4 + 1 + c]));
          for (let c = 0; c < 12; c++) assert.ok(Number.isFinite(actual.readFloatLE(r * 48 + c * 4)));
        }
        assert.ok(hits > 20 && hits < rays.length / 8); assert.ok(maximumDistanceError <= .0001 && maximumUvError <= .001);
        uniform[98] = 0; device.queue.writeBuffer(sceneUniform, 0, uniform);
        const absent = await dispatch(`pose${i}-absent.bin`);
        for (let r = 0; r < rays.length / 8; r++) assert.ok(absent.readFloatLE(r * 48) < 0);
        uniform[98] = -pose.packet.nodeCount; uniform[99] = pose.packet.data.length + 16;
        device.queue.writeBuffer(sceneUniform, 0, uniform);
        const invalidRange = await dispatch(`pose${i}-invalid-range.bin`);
        for (let r = 0; r < rays.length / 8; r++) assert.ok(invalidRange.readFloatLE(r * 48) < 0);
        uniform[99] = pose.packet.triangleOffset; uniform[98] = -pose.packet.nodeCount + .5;
        device.queue.writeBuffer(sceneUniform, 0, uniform);
        const fractional = await dispatch(`pose${i}-fractional.bin`);
        for (let r = 0; r < rays.length / 8; r++) assert.ok(fractional.readFloatLE(r * 48) < 0);
        receipts.push({ seconds: pose.seconds, hits, misses: rays.length / 8 - hits, maximumDistanceError, maximumUvError,
          vertices: pose.vertexCount, triangles: pose.triangleCount, nodes: pose.packet.nodeCount, triangleOffset: pose.packet.triangleOffset });
      }
      // Two coincident UV seams, deliberately visited in reverse index order.
      // Exact ties must retain the original indexed-mesh material ownership.
      const tiePacket = new Float32Array(56), tieUniform = new Float32Array(128);
      for (let node = 0; node < 3; node++) {
        tiePacket.set([-1, -1, 3, 3, 1, 1, 3, node === 0 ? -1 : 2 - node], node * 8);
      }
      for (let tri = 0; tri < 2; tri++) tiePacket.set([-1, -1, 3, 1, -1, 3, 0, 1, 3,
        ...Array.from({ length: 3 }, () => tri === 0 ? [.1, .2] : [.8, .9]).flat(), 0], 24 + tri * 16);
      tieUniform[98] = -3; tieUniform[99] = 24;
      await save('tie-packet.bin', tiePacket); await save('tie-uniform.bin', tieUniform);
      const tieGroup = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: buffer(tieUniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
        { binding: 2, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
        { binding: 7, resource: { buffer: buffer(tiePacket, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST) } }, ...textures,
      ] });
      const tieReadback = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ), tieEncoder = device.createCommandEncoder();
      const tiePass = tieEncoder.beginComputePass();
      try { tiePass.setPipeline(pipeline); tiePass.setBindGroup(0, tieGroup); tiePass.setBindGroup(1, group1);
        tiePass.dispatchWorkgroups(Math.ceil(rays.length / 8 / 64)); } finally { tiePass.end(); }
      tieEncoder.copyBufferToBuffer(result, 0, tieReadback, 0, size); device.queue.submit([tieEncoder.finish()]); await tieReadback.mapAsync(GPUMapMode.READ);
      let tieActual; try { tieActual = Buffer.from(new Uint8Array(tieReadback.getMappedRange())); } finally { tieReadback.unmap(); }
      await save('tie-actual.bin', tieActual); let tieHits = 0;
      for (let r = 0; r < rays.length / 8; r++) if (tieActual.readFloatLE(r * 48) > 0) {
        tieHits++; assert.ok(Math.abs(tieActual.readFloatLE(r * 48 + 4) - .1) < .00001);
        assert.ok(Math.abs(tieActual.readFloatLE(r * 48 + 8) - .2) < .00001);
      }
      assert.ok(tieHits > 0);
      const opticalPrimary = await runCharacterOpticalPrimary({ device, h, pose: poses[1], textureViews: textures, own, save });
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, rayCount: rays.length / 8, poses: receipts, opticalPrimary,
        sourceAsset: poses[0].sourceAsset, invalidMetadataControls: ['absent', 'invalid-range', 'fractional'],
        equalDistanceTie: { hits: tieHits, preferredTriangle: 0, reversedLeafOrder: true }, errors,
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual full FBX/CPU-skinned poses, shared BVH/material and optical primary. Independent brute-indexed CPU nearest-hit/UV, absent-packet and supplied optical-ray/pinhole controls; no full transport/reconstruction, raster parity, ordinary FPS or activation.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; for (const r of resources) try { r.destroy(); } catch (error) { cleanup.push(error); }
      closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Character fixture destruction deadline')), 2000); })]); }
      catch (error) { cleanup.push(error); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Character fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
