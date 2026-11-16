import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRigidPrimaryPass } from '../rhi/rigid-primary-pass.mjs';
import { buildGeographicMeshQueryFixture } from './helpers/geographic-mesh-query-fixture.mjs';
import { createGeographicRasterCamera } from './helpers/geographic-raster-camera.mjs';
import { bruteStaticMesh } from './static-mesh-query-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { createStaticMeshQueryPass } from '../rhi/static-mesh-query-pass.mjs';
import { getTriangleIntersectionWGSL } from '../shaders/webgpu/shared-triangle.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { RAY_ALIGNED_TRIANGLE_CANDIDATE } from './helpers/ray-aligned-triangle-candidate.mjs';
import { createRebasedStaticSurface } from '../rhi/rebased-static-surface.mjs';
import { buildAdaptiveReliefQueryFixture } from './helpers/adaptive-relief-query-fixture.mjs';
import {createRigidPrimaryWGSL} from '../shaders/webgpu/rigid-primary.mjs';
import {createTerrainSurfacePublication} from '../rhi/terrain-surface-publication.mjs';

export async function run([dawn, output, predicate = 'canonical', ownerMode = 'split', geometry = 'geographic', depthMode = 'interpolated']) {
  assert.ok(['canonical', 'ray-aligned'].includes(predicate), 'Explicit query predicate required');
  assert.ok(['split', 'paired', 'published'].includes(ownerMode), 'Explicit surface owner mode required');
  assert.ok(['geographic', 'adaptive', 'conforming'].includes(geometry), 'Explicit geometry fixture required');
  assert.ok(['interpolated', 'ray-plane'].includes(depthMode), 'Explicit depth mode required');
  const rayPlaneDepth = depthMode === 'ray-plane';
  assert.ok(ownerMode !== 'published' || geometry === 'adaptive' && rayPlaneDepth, 'Published QA requires adaptive ray-plane geometry');
  assert.ok(geometry !== 'conforming' || ownerMode === 'paired' && rayPlaneDepth,
    'Conforming QA requires the paired ray-plane owner');
  await mkdir(output);
  let adaptive = geometry === 'adaptive' ? buildAdaptiveReliefQueryFixture() : null;
  if(geometry === 'conforming'){
    const {buildConformingReliefQueryFixture}=await import('./helpers/conforming-relief-query-fixture.mjs');
    adaptive=buildConformingReliefQueryFixture();
  }
  const fixture = adaptive ? { ...adaptive, frame: adaptive.metadata.frame }
    : await buildGeographicMeshQueryFixture(await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const cameraFrame = fixture.cameraFrame ?? fixture.frame;
  const camera = await createGeographicRasterCamera(cameraFrame), { size, rays } = camera;
  await writeFile(join(output, 'fixture.json'), JSON.stringify({ geometry, metadata: fixture.metadata,
    frame: fixture.frame, size, packet: { ...fixture.packet, data: undefined } }, null, 2), { flag: 'wx' });
  for (const [name, data] of Object.entries({ packet: fixture.packet.data, rays, uniforms: camera.uniforms,
    positions: fixture.renderMeshes[0].positions, indices: fixture.renderMeshes[0].indices }))
    await writeFile(join(output, name + '.bin'), data, { flag: 'wx' });
  const expected = Array.from({ length: size * size }, (_, i) => bruteStaticMesh(fixture.packet, Array.from(rays.subarray(i * 8, i * 8 + 8))));
  assert.ok(expected.every(r => r && r.t > 0), 'Entire authored viewport must intersect tile');
  const transport = await loadRayTransport('glass');
  const triangleSource = predicate === 'canonical' ? getTriangleIntersectionWGSL(transport.ray.createRayCharacterWGSL()) : RAY_ALIGNED_TRIANGLE_CANDIDATE;
  await writeFile(join(output, 'triangle.wgsl'), triangleSource, { flag: 'wx' });
  await writeFile(join(output, 'raster.wgsl'), createRigidPrimaryWGSL({planetMaterial:rayPlaneDepth,rayPlaneDepth}), { flag: 'wx' });
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = [];
    const own = r => (owned.push(r), r);
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    let owner, queryOwner, pendingQuery, surface, pendingRaster;
    const timer = setTimeout(() => device.destroy(), 30000);
    try {
      const map = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: map }, new Uint8Array([128, 128, 128, 255]), { bytesPerRow: 4 }, [1, 1]);
      const mapView = map.createView(), sampler = device.createSampler();
      if (ownerMode === 'paired' || ownerMode === 'published') {
        // Prepared positions are already query-oriented: identity axes avoid a
        // second rotation. Conversion to F64 does not invent source precision.
        if(ownerMode === 'published'){
          surface=createTerrainSurfacePublication(device,{materials:[{colorView:mapView,sampler}],triangleSource,
            maxRays:size*size,maxNodeVisits:1024,maxBatches:1});
          assert.equal((await surface.stage({generation:1,result:fixture.cpuPreparation})).status,'prepared');
          assert.equal(surface.publish(),true);
        }else surface = await createRebasedStaticSurface(device, { geometry: {
          anchor: fixture.frame.queryOrigin, queryOrigin: fixture.frame.queryOrigin,
          axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
          meshes: fixture.renderMeshes.map(m => ({ ...m, positions: Float64Array.from(m.positions) })) },
          materials: [{ colorView: mapView, sampler }], triangleSource, maxRays: size * size, maxNodeVisits: 1024, maxBatches: 1,
          planetMaterial:rayPlaneDepth,rayPlaneDepth });
        queryOwner = { beginFrame: () => surface.beginFrame(), encode: (e, o) => surface.encodeQueries(e, o),
          afterSubmit: e => surface.afterSubmit(e), discard: e => surface.discard(e) };
        owner = { beginFrame: () => surface.beginFrame(), encode: (e, _mesh, o) => surface.encodeRaster(e, 0, o) };
      } else {
        owner = await createRigidPrimaryPass(device,{planetMaterial:rayPlaneDepth,rayPlaneDepth});
        queryOwner = await createStaticMeshQueryPass(device, { packet: fixture.packet, triangleSource,
          maxRays: size * size, maxNodeVisits: 1024, maxBatches: 1 });
      }
      const queryBuffer = (length, usage) => own(device.createBuffer({ size: length, usage }));
      const rayBuffer = queryBuffer(rays.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const queryBytes = (size * size + 3) * 64;
      const queryResult = queryBuffer(queryBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
      const queryReadback = queryBuffer(queryBytes, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      device.queue.writeBuffer(rayBuffer, 0, rays);
      device.queue.writeBuffer(queryResult, 0, new Uint32Array(queryBytes / 4).fill(0xdeadbeef));
      queryOwner.beginFrame(); pendingQuery = device.createCommandEncoder();
      queryOwner.encode(pendingQuery, { rays: rayBuffer, results: queryResult, count: size * size });
      pendingQuery.copyBufferToBuffer(queryResult, 0, queryReadback, 0, queryBytes);
      device.queue.submit([pendingQuery.finish()]); queryOwner.afterSubmit(pendingQuery); pendingQuery = null;
      await queryReadback.mapAsync(GPUMapMode.READ);
      const queryRaw = Buffer.from(queryReadback.getMappedRange().slice(0)); queryReadback.unmap();
      await writeFile(join(output, 'gpu-query.bin'), queryRaw, { flag: 'wx' });
      let maxGpuQueryOracleError = 0, maxNodeVisits = 0;
      for (let i = 0; i < expected.length; i++) {
        assert.equal(queryRaw.readFloatLE(i * 64 + 44), 1, `GPU query not a hit: ${i}`);
        assert.equal(queryRaw.readUint32LE(i * 64 + 60), 1, 'GPU query write witness');
        maxGpuQueryOracleError = Math.max(maxGpuQueryOracleError, Math.abs(queryRaw.readFloatLE(i * 64) - expected[i].t));
        maxNodeVisits = Math.max(maxNodeVisits, queryRaw.readUint32LE(i * 64 + 48));
      }
      for (let offset = size * size * 64; offset < queryBytes; offset += 4)
        assert.equal(queryRaw.readUint32LE(offset), 0xdeadbeef, 'GPU query tail canary');
      assert.ok(maxGpuQueryOracleError < .0002, `GPU query/oracle mismatch ${maxGpuQueryOracleError}`);
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const texture = format => own(device.createTexture({ size: [size, size], format, usage }));
      const hit = texture('rgba32float'), albedo = texture('rgba16float'), material = texture('rgba16float'), world = texture('rgba32float');
      const depth = own(device.createTexture({ size: [size, size], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT }));
      const mesh = surface ? 0 : owner.upload(fixture.renderMeshes[0], mapView, sampler);
      const baseline = new Float32Array(size * size * 4);
      for (let i = 0; i < size * size; i++) baseline[i * 4 + 3] = -1;
      device.queue.writeTexture({ texture: world }, baseline, { bytesPerRow: size * 16 }, [size, size]);
      const records = [];
      for (const shift of [0, 1]) {
        device.queue.writeTexture({ texture: hit }, baseline, { bytesPerRow: size * 16 }, [size, size]);
        const frame = camera.uniforms.slice();
        for (let k = 0; k < 3; k++) frame[28 + k] += shift * cameraFrame.axes[1][k];
        owner.beginFrame(); const encoder = device.createCommandEncoder(); pendingRaster = surface ? encoder : null;
        owner.encode(encoder, mesh, { frame, viewport: { x: 0, y: 0, width: size, height: size },
          hitView: hit.createView(), albedoView: albedo.createView(), materialView: material.createView(),
          sceneHitView: world.createView(), depthView: depth.createView(), clearDepth: true,
          primaryMaterial: { roughness: .8, reflectivity: .04, emission: 0 } });
        const bytesPerRow = Math.ceil(size * 16 / 256) * 256;
        const buffer = own(device.createBuffer({ size: bytesPerRow * size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        encoder.copyTextureToBuffer({ texture: hit }, { buffer, bytesPerRow }, [size, size]);
        device.queue.submit([encoder.finish()]);
        surface?.afterSubmit(encoder); pendingRaster = null;
        await buffer.mapAsync(GPUMapMode.READ);
        const bytes = Buffer.from(buffer.getMappedRange().slice(0)); buffer.unmap();
        await writeFile(join(output, `shift-${shift}-hit.bin`), bytes, { flag: 'wx' });
        let maxError = 0, minError = Infinity, maxRasterGpuQueryError = 0;
        for (let i = 0; i < expected.length; i++) {
          const distance = bytes.readFloatLE(Math.floor(i / size) * bytesPerRow + i % size * 16 + 12);
          assert.ok(distance > 0, `Raster miss ${i}`);
          const error = Math.abs(distance - expected[i].t);
          maxRasterGpuQueryError = Math.max(maxRasterGpuQueryError, Math.abs(distance - queryRaw.readFloatLE(i * 64)));
          maxError = Math.max(maxError, error); minError = Math.min(minError, error);
        }
        const gatePassed = shift ? minError > .5 : maxError < .002;
        records.push({ shiftMeters: shift, pixels: expected.length, minErrorMeters: minError, maxErrorMeters: maxError, maxRasterGpuQueryError, gatePassed });
      }
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
      return { adapter: adapter.info.description, predicate, ownerMode, geometry, depthMode, ...(surface ? { domain: surface.domain } : {}), records, gpuQuery: { hits: expected.length, maxGpuQueryOracleError, maxNodeVisits, tailCanaries: 3 },
        accepted: records.every(r => r.gatePassed), source: fixture.metadata, scope: 'Actual raster and GPU BVH with CPU brute triangle oracle. Not continuous scalar equivalence, scene integration or FPS acceptance.' };
    } finally {
      await device.queue.onSubmittedWorkDone().catch(() => {});
      if (pendingQuery) queryOwner?.discard(pendingQuery);
      if (pendingRaster) surface?.discard(pendingRaster);
      if (surface) { await surface.dispose(); await surface.whenIdle?.(); }
      else { await queryOwner?.dispose(); owner?.dispose(); }
      for (const r of owned.reverse()) r.destroy(); device.destroy(); clearTimeout(timer);
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => { console.log(JSON.stringify(r)); if (!r.accepted) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
