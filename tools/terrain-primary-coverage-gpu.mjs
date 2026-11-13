import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createRigidPrimaryPass } from '../rhi/rigid-primary-pass.mjs';
import { buildGeographicMeshQueryFixture } from './helpers/geographic-mesh-query-fixture.mjs';
import { createGeographicRasterCamera } from './helpers/geographic-raster-camera.mjs';
import { bruteStaticMesh } from './static-mesh-query-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const binary = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

/** Coverage diagnostic, not a tile-authority or planetary-clear certificate.
 * CLI: node tools/terrain-primary-coverage-gpu.mjs ABS_DAWN_INDEX ABS_NEW_OUTPUT
 */
export async function run([dawn, output]) {
  assert.ok([dawn, output].every(p => typeof p === 'string' && isAbsolute(p)), 'Absolute Dawn/output paths required');
  await mkdir(output);
  const pins = {};
  const save = async (name, value) => {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const files = ['tools/terrain-primary-coverage-gpu.mjs', 'tools/helpers/geographic-mesh-query-fixture.mjs',
    'tools/helpers/geographic-raster-camera.mjs', 'tools/static-mesh-query-gpu.mjs',
    'engine/render/rebased-static-mesh-query.mjs', 'engine/render/static-mesh-query-packet.mjs',
    'engine/character/shadow-bvh.mjs', 'engine/character/math.js', 'engine/world.js',
    'engine/terrain/height-grid.js', 'engine/terrain/global-relief.mjs', 'engine/terrain/global-relief-contract.mjs',
    'rhi/rigid-primary-pass.mjs', 'rhi/rigid-pro-pass.mjs', 'rhi/rigid-surface-pass.mjs',
    'engine/render/raster-primary-material.mjs', 'shaders/webgpu/rigid-primary.mjs',
    'shaders/webgpu/rigid-pro-surface.mjs', 'shaders/webgpu/rigid-surface.mjs'];
  for (const file of files) await save('source-' + file.replaceAll('/', '__'), await readFile(new URL('../' + file, import.meta.url)));
  const relief = await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url));
  await save('relief.airdem', relief);
  const fixture = await buildGeographicMeshQueryFixture(relief), base = await createGeographicRasterCamera(fixture.frame);
  assert.equal(base.size, 65);
  await save('fixture.json', fixture.metadata);
  for (const [i, mesh] of fixture.renderMeshes.entries()) for (const key of ['positions', 'normals', 'uvs', 'indices'])
    await save(`mesh-${i}-${key}.bin`, binary(mesh[key]));
  await save('packet.bin', binary(fixture.packet.data));
  await save('packet.json', { nodeCount: fixture.packet.nodeCount, triangleOffset: fixture.packet.triangleOffset,
    triCount: fixture.packet.triCount, bounds: fixture.packet.bounds });
  const scope = { window: {} };
  vm.runInNewContext(await readFile(new URL('../engine/character/math.js', import.meta.url), 'utf8'), scope);
  const xyz = a => ({ x: a[0], y: a[1], z: a[2] });
  const cases = [];
  for (const [name, east, below] of [['top-interior', 0, false], ['east-edge', 120, false],
    ['east-outside', 512, false], ['below', 0, true]]) {
    const eye = base.eye.map((v, k) => Math.fround((below ? -v : v) + east * fixture.frame.axes[0][k]));
    const up = base.up.map(v => below ? -v : v), forward = base.forward.map(v => below ? -v : v);
    const frame = base.uniforms.slice();
    scope.window.EngineCharacterMath.mat4ViewProjRayMatch(frame, xyz(base.right), xyz(up), xyz(forward), base.fov, 1, 1, .1, 1024);
    frame.set(eye.map(v => -v), 28); frame.set(frame.slice(0, 16), 64); frame.set(frame.slice(16, 32), 80);
    const rays = new Float32Array(65 * 65 * 8), scale = Math.tan(base.fov * Math.PI / 360);
    for (let y = 0; y < 65; y++) for (let x = 0; x < 65; x++) {
      const dx = (x + .5 - 32.5) / 65 * scale, dy = -(y + .5 - 32.5) / 65 * scale;
      const d = forward.map((v, k) => v + base.right[k] * dx + up[k] * dy), length = Math.hypot(...d);
      rays.set([...eye, .001, ...d.map(v => v / length), 1024], (y * 65 + x) * 8);
    }
    // Two-sided F64 CPU predicate over the SAME prepared F32 packet. It is not
    // a watertight GPU predicate or a canonical terrain root reference.
    const oracle = Array.from({ length: 65 * 65 }, (_, i) => bruteStaticMesh(fixture.packet, rays.subarray(i * 8, i * 8 + 8)));
    await save(name + '-rays.bin', binary(rays)); await save(name + '-frame.bin', binary(frame));
    await save(name + '-oracle.json', oracle); await save(name + '-camera.json', { eye, right: base.right, up, forward, fov: base.fov });
    cases.push({ name, frame, oracle });
  }
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = [], cleanupErrors = [], records = [];
    const own = r => (owned.push(r), r);
    let owner, closing = false, failure, scoped = false, timedOut = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push('device lost: ' + info.message); });
    const timer = setTimeout(() => { timedOut = true; errors.push('60 second GPU deadline'); closing = true; device.destroy(); }, 60000);
    try {
      device.pushErrorScope('validation'); scoped = true;
      owner = await createRigidPrimaryPass(device, { planetMaterial: true });
      const map = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: map }, new Uint8Array([128,128,128,255]), { bytesPerRow: 4 }, [1,1]);
      const sampler = device.createSampler(), handles = fixture.renderMeshes.map(mesh => owner.upload(mesh, map.createView(), sampler));
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const texture = format => own(device.createTexture({ size: [65,65], format, usage }));
      const hit = texture('rgba32float'), albedo = texture('rgba16float'), material = texture('rgba16float'), scene = texture('rgba32float');
      const depth = own(device.createTexture({ size: [65,65], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT }));
      const miss = new Float32Array(65 * 65 * 4);
      for (let i = 0; i < 65 * 65; i++) miss[i * 4 + 3] = -1;
      device.queue.writeTexture({ texture: scene }, miss, { bytesPerRow: 65 * 16 }, [65,65]);
      const bytesPerRow = Math.ceil(65 * 16 / 256) * 256;
      const read = own(device.createBuffer({ size: bytesPerRow * 65, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      for (const c of cases) {
        device.queue.writeTexture({ texture: hit }, miss, { bytesPerRow: 65 * 16 }, [65,65]);
        owner.beginFrame(); const encoder = device.createCommandEncoder();
        for (const [i, handle] of handles.entries()) owner.encode(encoder, handle, {
          frame: c.frame, viewport: { x: 0, y: 0, width: 65, height: 65 }, hitView: hit.createView(),
          albedoView: albedo.createView(), materialView: material.createView(), sceneHitView: scene.createView(),
          depthView: depth.createView(), clearDepth: i === 0,
          primaryMaterial: { roughness: .82, reflectivity: 0, emission: 0 } });
        encoder.copyTextureToBuffer({ texture: hit }, { buffer: read, bytesPerRow, rowsPerImage: 65 }, [65,65]);
        device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
        let raw;
        try { raw = Buffer.from(new Uint8Array(read.getMappedRange())); } finally { read.unmap(); }
        await save(c.name + '-hit.bin', raw);
        let expectedHits = 0, rasterHits = 0, missing = 0, unexpected = 0, maxDepthErrorMeters = 0, commonHits = 0;
        const mismatches = [];
        for (let i = 0; i < 65 * 65; i++) {
          const offset = Math.floor(i / 65) * bytesPerRow + i % 65 * 16;
          const values = Array.from({ length: 4 }, (_, k) => raw.readFloatLE(offset + k * 4));
          assert.ok(values.every(Number.isFinite), 'Finite hit0 including background');
          const actual = values[3] > 0, expected = c.oracle[i]?.triangle >= 0 && c.oracle[i].t > 0;
          if (expected) expectedHits++; if (actual) rasterHits++;
          if (expected && !actual) { missing++; mismatches.push({ index: i, kind: 'missing' }); }
          if (!expected && actual) { unexpected++; mismatches.push({ index: i, kind: 'unexpected' }); }
          if (expected && actual) { commonHits++; maxDepthErrorMeters = Math.max(maxDepthErrorMeters, Math.abs(values[3] - c.oracle[i].t)); }
        }
        const record = { name: c.name, expectedHits, rasterHits, missing, unexpected, commonHits,
          bytesPerRow, rowsPerImage: 65, width: 65, height: 65, format: 'rgba32float',
          maxDepthErrorMeters: commonHits ? maxDepthErrorMeters : null,
          coverageAccepted: missing === 0 && unexpected === 0,
          depthGateMeters: .002, depthAccepted: commonHits > 0 ? maxDepthErrorMeters < .002 : null };
        records.push(record); await save(c.name + '-comparison.json', { ...record, mismatches });
      }
      const validation = await device.popErrorScope(); scoped = false;
      if (validation) errors.push(validation.message);
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
    } catch (error) { failure = error; }
    finally {
      const attempt = async work => { try { await work(); } catch (e) { cleanupErrors.push(e.message); } };
      if (scoped) await attempt(async () => { const e = await device.popErrorScope(); if (e) errors.push(e.message); });
      let fenced = false;
      await attempt(async () => { await device.queue.onSubmittedWorkDone(); fenced = true; });
      closing = true;
      if (!fenced) { await attempt(() => device.destroy()); await attempt(() => device.lost); }
      await attempt(() => owner?.dispose());
      for (const resource of owned.reverse()) await attempt(() => resource.destroy());
      await attempt(() => device.destroy()); clearTimeout(timer);
    }
    const executionPassed = !failure && !timedOut && errors.length === 0 && cleanupErrors.length === 0 && records.length === 4;
    const report = { schema: 1, adapter: Object.fromEntries(['vendor','architecture','device','description','isFallbackAdapter'].map(k=>[k,adapter.info[k]])), executionPassed,
      coverageAccepted: executionPassed && records.every(r => r.coverageAccepted),
      depthAccepted: executionPassed && records.every(r => r.depthAccepted !== false), records, errors, cleanupErrors,
      ...(failure ? { failure: { message: failure.message, stack: failure.stack } } : {}), source: fixture.metadata, pins,
      scope: 'Four-view actual planetary-material raster versus two-sided CPU triangles from identical prepared F32 mesh. Missing/backface coverage is not accepted. No canonical-v4 root equivalence, planetary clearance, runtime or performance acceptance.' };
    await save('report.json', report);
    if (failure) throw failure;
    return report;
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => { console.log(JSON.stringify(r)); if (!r.executionPassed || !r.coverageAccepted || !r.depthAccepted) process.exitCode = 1; })
    .catch(e => { console.error(e); process.exitCode = 1; });
