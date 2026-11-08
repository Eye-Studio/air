import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { loadOpticalLabMotionFrames } from './helpers/optical-lab-motion-frames.mjs';
import { createOpticalLabMotionHost } from './helpers/optical-lab-motion-host.mjs';
import { createOpticalEvidenceReader } from './helpers/optical-evidence-reader.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';
import { createOpticalTransportAov } from '../shaders/webgpu/optical-transport-aov.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 512, H = 320, N = W * H, STEP = 8, STRIDE = 512;
const ROLES = ['specular', 'glossy'], sha = b => createHash('sha256').update(b).digest('hex');

/** Read-only diagnostic execution. Probe data is not a filtered image, an
 * optical-depth certificate, a production allocation or performance acceptance. */
export async function run([dawn, output]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, raw, compressed = false) => {
    raw = typeof raw === 'string' ? Buffer.from(raw) : Buffer.from(raw.buffer ?? raw, raw.byteOffset ?? 0, raw.byteLength ?? raw.length);
    const stored = compressed ? gzipSync(raw, { level: 1 }) : raw, file = name + (compressed ? '.gz' : '');
    await writeFile(join(output, file), stored, { flag: 'wx' });
    pins[name] = { file, compressed, bytes: raw.length, sha256: sha(raw), storedBytes: stored.length, storedSha256: sha(stored) };
  };
  for (const p of ['tools/optical-transport-aov-gpu.mjs', 'shaders/webgpu/optical-transport-aov.mjs',
    'rhi/webgpu-aperture-transport.mjs', 'shaders/webgpu/ray-specular-transport-builder.js',
    'shaders/webgpu/ray-glossy-transport-builder.js', 'shaders/webgpu/glossy-dry-compact.mjs',
    'tools/helpers/optical-lab-motion-host.mjs', 'tools/helpers/optical-lab-motion-frames.mjs'])
    await save('source-' + p.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + p, import.meta.url)));
  const fixture = await loadOpticalLabMotionFrames(), api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], own = r => (resources.push(r), r), errors = [], capturedRecords = new Map();
    let host, transport, ticket, submitted = false, scoped = false, closing = false, failure;
    const onError = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const proxy = new Proxy(device, { get(target, key) {
      if (key === 'createBuffer') return descriptor => {
        const b = target.createBuffer(descriptor), match = /^optical-(specular|glossy)-tile-records$/.exec(descriptor.label ?? '');
        if (match) { assert.ok(!capturedRecords.has(match[1])); capturedRecords.set(match[1], b); } return b;
      };
      const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
    } });
    const ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const buffer = (v, usage) => { const b = own(device.createBuffer({ size: typeof v === 'number' ? v : v.byteLength, usage }));
      if (typeof v !== 'number') device.queue.writeBuffer(b, 0, v); return b; };
    const readback = size => buffer(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const map = async b => { await b.mapAsync(GPUMapMode.READ); try { return Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); } };
    const texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    try {
      device.pushErrorScope('validation'); scoped = true;
      host = await createOpticalLabMotionHost({ device, save: async () => {}, indices: fixture.indices, vertexCount: 65691 });
      const { h, params } = host;
      transport = createWebGPUApertureTransport({ device: proxy, h, params, sceneLayout: host.sceneLayout,
        capacity: [128, 128], bindingCache: true, features: { reflections: true, glossy: true } }); await transport.prepare({ enabled: true });
      assert.equal(capturedRecords.size, 2);
      const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture), colors = Object.fromEntries(['lit', 'temp', 'scratch'].map(k => [k, texture('rgba16float')]));
      const dense = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dense }, new Uint32Array(N / 64).fill(1), { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
      const fullTile = buffer(new Uint32Array([0, 0, W, H]), ub), tiles = []; let probes = 0;
      for (let y = 0; y < H; y += 128) for (let x = 0; x < W; x += 128) {
        const tile = [x, y, Math.min(128, W - x), Math.min(128, H - y)], count = Math.ceil(tile[2] / STEP) * Math.ceil(tile[3] / STEP);
        tiles.push({ tile, tileBuffer: buffer(new Uint32Array(tile), ub), offset: probes * STRIDE, probes: count }); probes += count;
      }
      assert.equal(probes, N / 64); await save('tiles.json', JSON.stringify(tiles.map(({ tile, offset, probes }) => ({ tile, offset, probes })), null, 2));
      const outputBuffer = buffer(128 * 128 * STRIDE, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
      const outLayout = device.createBindGroupLayout({ entries: [{ binding: 15, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }] });
      const outGroup = device.createBindGroup({ layout: outLayout, entries: [{ binding: 15, resource: { buffer: outputBuffer } }] });
      const compiled = new Map();
      for (const role of ROLES) for (const sampleStep of [STEP, 1]) {
        const artifact = createOpticalTransportAov({ h, params, role, sampleStep });
        assert.equal(artifact.manifest.probeStride, STRIDE); assert.equal(artifact.manifest.sampleStep, sampleStep);
        await save(`${role}-step${sampleStep}.wgsl`, artifact.code); await save(`${role}-step${sampleStep}-manifest.json`, JSON.stringify(artifact.manifest, null, 2));
        const module = device.createShaderModule({ code: artifact.code });
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error').map(m => m.message), []);
        const recordLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'read-only-storage', minBindingSize: artifact.manifest.recordStride } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } }] });
        const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [host.sceneLayout, outLayout, recordLayout] }),
          compute: { module, entryPoint: artifact.entryPoint } });
        const groups = tiles.map(t => device.createBindGroup({ layout: recordLayout, entries: [{ binding: 0, resource: { buffer: capturedRecords.get(role) } },
          { binding: 1, resource: { buffer: t.tileBuffer } }] }));
        compiled.set(`${role}:${sampleStep}`, { pipeline, groups });
      }
      const reads = Object.fromEntries(ROLES.map(role => [role, { aov: readback(probes * STRIDE), before: readback(N * 8), after: readback(N * 8), dense: readback(128 * 128 * STRIDE) }]));
      const primaryRead = readback(N * 16), materialRead = readback(N * 8), directRead = readback(N * 8), hostRead = readback(N * 8);
      const records = [];
      for (const cameraCase of ['authored', 'downward']) {
        const authored = fixture.frames[cameraCase === 'authored' ? 15 : 63], uniform = Buffer.from(authored.uniform), pitch = 20 * Math.PI / 180;
        if (cameraCase === 'downward') for (const [word, values] of [[72, [0, -Math.sin(pitch), Math.cos(pitch)]], [80, [0, Math.cos(pitch), Math.sin(pitch)]]])
          values.forEach((v, i) => uniform.writeFloatLE(v, (word + i) * 4));
        let e = device.createCommandEncoder(); submitted = false; ticket = host.encodeFrame({ encoder: e, frame: { ...authored, uniform } });
        e.copyTextureToBuffer({ texture: ticket.raw }, { buffer: hostRead, bytesPerRow: W * 8 }, [W, H]);
        device.queue.submit([e.finish()]); submitted = true; await ticket.afterSubmit();
        const main = ticket, sharp = await map(hostRead), archived = await createOpticalEvidenceReader(new URL(`../docs/evidence/dof-radiance-reuse-rejected-20261108/${cameraCase}/`, import.meta.url));
        assert.deepEqual(uniform, await archived.readArtifact('uniform.bin')); await save(`${cameraCase}-uniform.bin`, uniform);
        for (const [phase, sampleIndex, center] of [['center', 0, true], ['sample0', 0, false], ['sample31', 31, false]]) {
          const sequenceBuffer = buffer(packAperturePixelFrame({ sampleIndex, count: 64, seed: 0, enabled: true }), ub), stem = `${cameraCase}-${phase}`;
          const encoder = device.createCommandEncoder(), common = { encoder, sceneGroup: main.sceneGroup, primary, colors, demand: dense, sequenceBuffer, center, primaryOwner: 'ray-aperture', lateRaster: false };
          const pt = transport.encodePrimary({ ...common, tileBuffer: fullTile });
          const copyTile = (t, target, work) => encoder.copyTextureToBuffer({ texture: t, origin: work.tile.slice(0, 2) },
            { buffer: target, offset: (work.tile[1] * W + work.tile[0]) * 8, bytesPerRow: W * 8 }, work.tile.slice(2));
          const probe = (role, step, index) => { const p = compiled.get(`${role}:${step}`), work = tiles[index], pass = encoder.beginComputePass();
            pass.setPipeline(p.pipeline); pass.setBindGroup(0, main.sceneGroup); pass.setBindGroup(1, outGroup); pass.setBindGroup(2, p.groups[index]);
            pass.dispatchWorkgroups(Math.ceil(work.tile[2] / step / 8), Math.ceil(work.tile[3] / step / 8)); pass.end(); };
          for (const [i, work] of tiles.entries()) {
            transport.encodeSample({ ...common, ...work, primaryTicket: pt });
            for (const role of ROLES) copyTile(colors[role === 'specular' ? 'temp' : 'scratch'], reads[role].before, work);
            for (const role of ROLES) {
              probe(role, STEP, i); encoder.copyBufferToBuffer(outputBuffer, 0, reads[role].aov, work.offset, work.probes * STRIDE);
              if (cameraCase === 'authored' && center && i === 0) { probe(role, 1, i); encoder.copyBufferToBuffer(outputBuffer, 0, reads[role].dense, 0, 128 * 128 * STRIDE); }
            }
            for (const role of ROLES) copyTile(colors[role === 'specular' ? 'temp' : 'scratch'], reads[role].after, work);
          }
          for (const [texture, target, stride] of [[primary[0], primaryRead, 16], [primary[2], materialRead, 8], [colors.lit, directRead, 8]])
            encoder.copyTextureToBuffer({ texture }, { buffer: target, bytesPerRow: W * stride }, [W, H]);
          device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
          const phaseError = await device.popErrorScope(); scoped = false;
          assert.equal(phaseError, null, phaseError?.message); assert.deepEqual(errors, []);
          device.pushErrorScope('validation'); scoped = true;
          const g0 = await map(primaryRead), g2 = await map(materialRead), lit = await map(directRead), primaryProbes = Buffer.alloc(probes * 32), roleStats = [];
          let specularOutput;
          for (const role of ROLES) {
            const aov = await map(reads[role].aov), before = await map(reads[role].before), after = await map(reads[role].after);
            assert.deepEqual(before, after, 'read-only probes cannot alter rendered HDR');
            if (role === 'specular') specularOutput = before;
            if (role === 'glossy') assert.deepEqual(after, center ? sharp : await archived.readArtifact(`${phase}-reference.bin`), 'normal renderer changed');
            let active = 0, applied = 0, multiple = 0, maxComposeError = 0, maxOutputError = 0;
            for (const work of tiles) for (let q = 0; q < work.probes; q++) {
              const columns = Math.ceil(work.tile[2] / STEP), x = work.tile[0] + (q % columns) * STEP + 4, y = work.tile[1] + Math.floor(q / columns) * STEP + 4;
              const pixel = y * W + x, at = work.offset + q * STRIDE, probeIndex = at / STRIDE;
              for (let c = 0; c < STRIDE / 4; c++) assert.ok(Number.isFinite(aov.readFloatLE(at + c * 4)));
              const r = (row, c) => aov.readFloatLE(at + row * 16 + c * 4), enabled = r(0, 0) > .5, reflection = r(0, 2) > .5, count = r(0, 3), mix = r(3, 3);
              assert.ok(Number.isInteger(count) && count >= 0 && count <= 6); assert.ok(mix >= 0 && mix <= 1);
              if (!enabled) continue; active++; applied += reflection; multiple += count > 1;
              for (let c = 0; c < 4; c++) assert.equal(r(1, c), g0.readFloatLE(pixel * 16 + c * 4));
              assert.equal(r(2, 3), decodeHalf(g2.readUInt16LE(pixel * 8)));
              const source = role === 'specular' ? lit : specularOutput;
              for (let c = 0; c < 3; c++) assert.equal(r(4, c), decodeHalf(source.readUInt16LE(pixel * 8 + c * 2)));
              let weightSum = 0; const reflected = [0, 0, 0];
              for (let i = 0; i < 6; i++) {
                const row = 8 + i * 4;
                if (i >= count) { for (let j = 0; j < 16; j++) assert.equal(aov.readFloatLE(at + row * 16 + j * 4), 0); continue; }
                const weight = r(row, 3); assert.ok(weight >= 0); weightSum += weight;
                for (let c = 0; c < 3; c++) reflected[c] += r(row, c) * weight;
              }
              for (let c = 0; c < 3; c++) {
                const expected = r(4, c) * (1 - mix) + reflected[c] / Math.max(weightSum, .001) * mix;
                const err = Math.abs(expected - r(5, c)); assert.ok(err <= 2e-5 + Math.abs(expected) * 3e-6); maxComposeError = Math.max(maxComposeError, err);
                const outputValue = decodeHalf(after.readUInt16LE(pixel * 8 + c * 2)), outputError = Math.abs(outputValue - r(5, c));
                assert.ok(outputError <= 2e-7 + Math.abs(r(5, c)) * .001); maxOutputError = Math.max(maxOutputError, outputError);
              }
              g0.copy(primaryProbes, probeIndex * 32, pixel * 16, pixel * 16 + 16); g2.copy(primaryProbes, probeIndex * 32 + 16, pixel * 8, pixel * 8 + 8); lit.copy(primaryProbes, probeIndex * 32 + 24, pixel * 8, pixel * 8 + 8);
            }
            assert.ok(active > 0, JSON.stringify({ cameraCase, phase, role, active, applied, multiple }));
            await save(`${stem}-${role}-aov.bin`, aov, true); await save(`${stem}-${role}-before.bin`, before, true); await save(`${stem}-${role}-after.bin`, after, true);
            if (cameraCase === 'authored' && center) {
              const denseAov = await map(reads[role].dense), first = tiles[0];
              for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
                const at = ((y * 8 + 4) * 128 + x * 8 + 4) * STRIDE, sparseAt = first.offset + (y * 16 + x) * STRIDE;
                assert.deepEqual(denseAov.subarray(at, at + STRIDE), aov.subarray(sparseAt, sparseAt + STRIDE), 'dense/default per-pixel ABI differs');
              }
              await save(`${stem}-${role}-dense-tile.bin`, denseAov, true);
            }
            roleStats.push({ role, active, applied, multiple, maxComposeError, maxOutputError, beforeSha256: sha(before), afterSha256: sha(after) });
          }
          await save(`${stem}-primary-probes.bin`, primaryProbes, true); records.push({ cameraCase, frame: authored.frame, phase, sampleIndex, center, roles: roleStats });
        }
      }
      // Some views contain no rough reflective materials. Require live paths
      // across the capture, not in each individual view; inactive rows stay zero.
      for (const role of ROLES) {
        const stats = records.flatMap(record => record.roles).filter(record => record.role === role);
        assert.ok(stats.some(record => record.applied > 0), `No live ${role} path captured`);
        if (role === 'glossy') assert.ok(stats.some(record => record.multiple > 0), 'No multi-path Glossy captured');
      }
      assert.deepEqual(errors, []); const error = await device.popErrorScope(); scoped = false; assert.equal(error, null, error?.message);
      await transport.dispose(); await host.dispose();
      return { executionPassed: true, width: W, height: H, sampleStep: STEP, probeStride: STRIDE, records, errors,
        adapter: Object.fromEntries(['vendor', 'architecture', 'device', 'description'].map(k => [k, adapter.info[k]])),
        hostAfter: host.getStatus(), transportAfter: transport.getStatus(), ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
        scope: 'Readonly tile-local transport path AOV capture and affine recomposition; not optical-depth assignment, a finished DOF image, motion, native or frame-budget admission.' };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = [];
      if (ticket && !submitted) try { ticket.discard(); } catch (e) { cleanup.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      for (const child of [transport, host]) try { await child?.dispose(); } catch (e) { cleanup.push(e); }
      if (scoped) try { await device.popErrorScope(); } catch (e) { cleanup.push(e); }
      resources.reverse().forEach(r => { try { r.destroy(); } catch (e) { cleanup.push(e); } }); closing = true; device.destroy(); device.removeEventListener('uncapturederror', onError);
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'AOV cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' }); return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
