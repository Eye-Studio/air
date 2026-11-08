import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withRayPrimaryGBuffer } from '../shaders/webgpu/ray-primary-gbuffer.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { cameraRay } from './dof-occlusion-reference.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 32, H = 16, N = W * H;
const sha = b => createHash('sha256').update(b).digest('hex');
const once = (s, a, b) => { assert.equal(s.split(a).length, 2, a); return s.replace(a, b); };

/** One dry Lab role per process. Canonical CPU-camera reference, not a second
 * lighting implementation, world-anchor certificate, image or FPS acceptance. */
export async function run([dawn, output, role = 'direct']) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); assert.ok(['direct', 'specular', 'glossy'].includes(role));
  await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  await save('source-tools__optical-line-transport-gpu.mjs.txt', await readFile(new URL(import.meta.url)));
  const root = new URL('../docs/evidence/optical-live-graph-20261108/', import.meta.url);
  const indexBytes = await readFile(new URL('index.json', root)), index = JSON.parse(indexBytes);
  await save('input-index.json', indexBytes);
  const input = async name => {
    const p = index.artifacts[name]; assert.ok(p, name);
    const url = new URL(p.file, root); assert.ok(url.href.startsWith(root.href));
    const stored = await readFile(url); assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
    const bytes = p.compressed ? gunzipSync(stored) : stored;
    assert.equal(bytes.length, p.bytes); assert.equal(sha(bytes), p.sha256); await save('input-' + name, bytes); return bytes;
  };
  const uniform = await input('input-scene-uniform.bin'); assert.equal(uniform.length, 512);
  const mesh = await input('pose0-packet.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  const nodeCount = (mesh.length / 4 - 94800 * 16) / 8;
  assert.ok(Number.isInteger(nodeCount) && nodeCount > 0);
  const set = (word, values) => values.forEach((v, i) => uniform.writeFloatLE(v, (word + i) * 4));
  set(0, [W, H, 0, 0]); set(4, [0, 0, 0, 60]); set(10, [.3, 4]);
  set(12, [0, 1, 1, 1]); set(16, [1, role === 'glossy' ? 1 : 0, 1, 0]); set(24, [30, 0, 0, 3]);
  set(35, [0]); set(40, [0, 1, 0, 0]); set(44, [0]); set(56, [0, -1000, 0, 0]);
  set(64, [0]); set(72, [0, 0, 1, 0]); set(76, [1, 0, 0, 0]); set(80, [0, 1, 0, 1]);
  set(90, [2]); set(97, [1, -nodeCount, nodeCount * 8]); set(107, [0]);
  const lamps = new Float32Array([-1.5, 1.5, 1, .08, 1.5, 1.5, 1, 3, 1, .4, .2, 0,
    -2, .5, 3, .1, -2, 2.5, 3, 2, .2, .5, 1, 0]);
  const dark = lamps.slice(); dark[7] = dark[19] = 0;
  await save('scene-uniform.bin', uniform); await save('lamps.bin', lamps); await save('lamps-zero.bin', dark);
  const baseH = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const h = withRayPrimaryGBuffer(baseH);
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
  // The graph installs its own exclusive ray-material facade; never double-wrap.
  const graph = createApertureTransportGraph({ h: baseH, params, features: { reflections: true, glossy: true } });
  const actual = graph.roles.find(r => r.id === role).graph;
  const canonical = h.manifest[{ direct: 'buildDirectTransportWGSL', specular: 'buildSpecularTransportWGSL', glossy: 'buildGlossyTransportWGSL' }[role]](h.ray, params);
  assert.equal(actual.manifest.bytesPerPixel, { direct: 16, specular: 384, glossy: 1120 }[role]);
  await save('actual-manifest.json', JSON.stringify(actual.manifest, null, 2));
  await save('reference-manifest.json', JSON.stringify(canonical.manifest, null, 2));
  const tileWords = new Uint32Array([0, 0, W, H]), demandWords = new Uint32Array(W * H / 64).fill(1);
  const sequenceBytes = packAperturePixelFrame({ sampleIndex: 0, count: 4, seed: 123, enabled: true });
  const inputHdr = new Uint16Array(N * 4).map((_, i) => [0x3000, 0x3400, 0x3800, 0x3c00][i % 4]);
  await save('tile.bin', tileWords); await save('demand.bin', demandWords);
  await save('sequence.bin', sequenceBytes); await save('input-hdr.bin', inputHdr);
  const range = h.window.EngineDirectTransportBuilder.functionRange, entryPoint = role + 'Main';
  const reference = Object.fromEntries(Object.entries(canonical.files).map(([name, code]) => {
    assert.doesNotMatch(code, /@group\s*\(\s*3\s*\)/);
    const entry = range(code, entryPoint).text;
    const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
    const main = once(entry, bounds, bounds + '\n  let qaRay = qaRays[u32(pixel.y)*32u+u32(pixel.x)];\n  qaOrigin=qaRay.origin.xyz; qaDirection=qaRay.direction.xyz;');
    let source = code.replace(entry, main);
    for (const [fn, body] of [['uCamPos', 'return qaOrigin;'], ['proCameraRay', 'return qaDirection;']]) {
      if (!new RegExp(`\\bfn\\s+${fn}\\s*\\(`).test(source)) continue;
      const old = range(source, fn).text, open = old.indexOf('{');
      source = once(source, old, old.slice(0, open + 1) + body + '}');
    }
    return [name, `struct QaLineRay { origin:vec4f,direction:vec4f }
@group(3) @binding(0) var<storage,read> qaRays:array<QaLineRay>;
var<private> qaOrigin:vec3f; var<private> qaDirection:vec3f;
` + source];
  }));
  const sceneInputs = new Map([[1, spheres], [6, boxes], [7, mesh], [12, Buffer.from(lamps.buffer)]]);
  for (const b of [16, 17]) sceneInputs.set(b, await input(`input-scene-binding${b}.bin`));
  const textures = [];
  for (const [binding, name] of [[8, 'color'], [9, 'normal'], [11, 'roughness']]) textures.push({ binding, png: PNG.sync.read(await input(`texture-${name}.png`)) });
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7, maxStorageBuffersPerShaderStage: 8 } });
    const resources = [], errors = [], own = r => (resources.push(r), r), compileMs = {};
    let closing = false, failure;
    const listener = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', listener);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    try {
      device.pushErrorScope('validation');
      const sceneBuffers = new Map([...sceneInputs].map(([b, data]) => [b, buffer(data, storage)])); sceneBuffers.set(0, buffer(uniform, ub));
      const views = new Map();
      for (const { binding, png } of textures) {
        const t = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        const pixels = Buffer.alloc(png.data.length);
        for (let y = 0; y < png.height; y++) png.data.copy(pixels, y * png.width * 4, (png.height - 1 - y) * png.width * 4, (png.height - y) * png.width * 4);
        device.queue.writeTexture({ texture: t }, pixels, { bytesPerRow: png.width * 4 }, [png.width, png.height]); views.set(binding, t.createView());
      }
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
          : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const sceneGroup = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
        resource: sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : views.get(binding) ?? dummy.createView() })) });
      const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture), hdr = texture('rgba16float'), target = texture('rgba16float');
      device.queue.writeTexture({ texture: hdr }, inputHdr, { bytesPerRow: W * 8 }, [W, H]);
      const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: demand }, demandWords, { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
      const tile = buffer(tileWords, ub), sequence = buffer(sequenceBytes, ub);
      const compile = async (name, code, entry, layouts) => {
        await save(name + '.wgsl', code); const start = performance.now(), module = device.createShaderModule({ code });
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
        const p = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint: entry } });
        compileMs[name] = performance.now() - start; return p;
      };
      const layout = entries => device.createBindGroupLayout({ entries: entries.map(e => ({ visibility: GPUShaderStage.COMPUTE, ...e })) });
      const group = (l, entries) => device.createBindGroup({ layout: l, entries });
      const gOpt = layout([{ binding: 0, buffer: { type: 'uniform' } }, { binding: 1, texture: { sampleType: 'uint' } }]);
      const opt = group(gOpt, [{ binding: 0, resource: { buffer: sequence } }, { binding: 1, resource: demand.createView() }]);
      const gTile = layout([{ binding: 0, buffer: { type: 'uniform' } }]), tileGroup = group(gTile, [{ binding: 0, resource: { buffer: tile } }]);
      const gPrimary = layout(primary.map((t, binding) => ({ binding, storageTexture: { format: t.format, access: 'write-only' } })));
      const primaryGroup = group(gPrimary, primary.map((t, binding) => ({ binding, resource: t.createView() })));
      const primaryPipeline = await compile('primary', graph.primary, 'apertureVisibilityMain', [g0, gPrimary, gOpt, gTile]);
      async function read(encoder, items, prefix) {
        const records = items.map(([name, t]) => {
          const row = W * (t.format === 'rgba32float' ? 16 : 8), b = buffer(row * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [W, H]); return { name, b };
        });
        device.queue.submit([encoder.finish()]); const result = {};
        for (const { name, b } of records) {
          await b.mapAsync(GPUMapMode.READ); try { result[name] = Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); }
          await save(prefix + '-' + name + '.bin', result[name]);
        }
        return result;
      }
      let encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(primaryPipeline); [sceneGroup, primaryGroup, opt, tileGroup].forEach((g, i) => pass.setBindGroup(i, g)); pass.dispatchWorkgroups(4, 2); pass.end();
      const hits = await read(encoder, primary.map((t, i) => ['hit' + i, t]), 'primary');
      const makeRays = pinhole => {
        const rays = new Float32Array(N * 8), config = { width: W, height: H, apertureDiameter: .3, focusDistance: 4, fovScale: Math.tan(Math.PI / 6) };
        for (let p = 0; p < N; p++) {
          const lens = pinhole ? [0, 0] : [decodeHalf(hits.hit3.readUInt16LE(p * 8 + 4)), decodeHalf(hits.hit3.readUInt16LE(p * 8 + 6))];
          assert.ok(lens.every(Number.isFinite)); const ray = cameraRay(p % W, Math.floor(p / W), lens, config);
          rays.set([...ray.origin, 0, ...ray.direction, 0], p * 8);
        } return rays;
      };
      const rays = makeRays(false), wrongRays = makeRays(true); await save('rays.bin', rays); await save('rays-pinhole.bin', wrongRays);
      const gCpu = layout([{ binding: 0, buffer: { type: 'read-only-storage' } }]);
      const cpuGroups = [rays, wrongRays].map(r => group(gCpu, [{ binding: 0, resource: { buffer: buffer(r, storage) } }]));
      const banks = {};
      for (const [kind, files, manifest] of [['actual', actual.files, actual.manifest], ['reference', reference, canonical.manifest]]) {
        const record = buffer(N * manifest.bytesPerPixel, storage), stages = [];
        for (const [i, name] of manifest.stages.entries()) {
          const code = files[name], entries = [...code.matchAll(/@group\(1\)\s*@binding\((\d+)\)\s*var\s+\w+\s*:\s*texture_storage_2d<\s*(\w+)\s*,\s*(read|write)\s*>/g)].map(m => ({ binding: +m[1], storageTexture: { format: m[2], access: m[3] === 'write' ? 'write-only' : 'read-only' } }));
          assert.ok(entries.length >= 4); const io = layout(entries), ioGroup = group(io, entries.map(e => ({ binding: e.binding,
            resource: (e.binding < 4 ? primary[e.binding] : e.storageTexture.access === 'write-only' ? target : hdr).createView() })));
          const readOnly = new RegExp(`var<storage,\\s*read>\\s+${role}StageRecords`).test(code);
          const recLayout = layout([{ binding: 0, buffer: { type: readOnly ? 'read-only-storage' : 'storage' } }, { binding: 1, buffer: { type: 'uniform' } }]);
          const recGroup = group(recLayout, [{ binding: 0, resource: { buffer: record } }, { binding: 1, resource: { buffer: tile } }]);
          const pipeline = await compile(kind + '-' + name, code, entryPoint, [g0, io, recLayout, kind === 'actual' ? gOpt : gCpu]);
          stages.push({ pipeline, ioGroup, recGroup, z: manifest.dispatchWorkgroupsZ?.[manifest.stageOrder[i]] ?? 1 });
        } banks[kind] = { stages, record, bytes: N * manifest.bytesPerPixel };
      }
      async function execute(kind, wrong = false, zero = false) {
        device.queue.writeBuffer(sceneBuffers.get(12), 0, zero ? dark : lamps);
        const bank = banks[kind]; device.queue.writeBuffer(bank.record, 0, new Uint32Array(bank.bytes / 4).fill(0x7fc0a111));
        device.queue.writeTexture({ texture: target }, new Uint16Array(N * 4).fill(0x7e11), { bytesPerRow: W * 8 }, [W, H]);
        const enc = device.createCommandEncoder();
        if (zero) {
          const p = enc.beginComputePass(); p.setPipeline(primaryPipeline);
          [sceneGroup, primaryGroup, opt, tileGroup].forEach((g, i) => p.setBindGroup(i, g));
          p.dispatchWorkgroups(4, 2); p.end();
        }
        for (const s of bank.stages) { const p = enc.beginComputePass(); p.setPipeline(s.pipeline);
          [sceneGroup, s.ioGroup, s.recGroup, kind === 'actual' ? opt : cpuGroups[wrong ? 1 : 0]].forEach((g, i) => p.setBindGroup(i, g));
          p.dispatchWorkgroups(4, 2, s.z); p.end(); }
        return (await read(enc, [['hdr', target], ...(zero ? primary.map((t, i) => ['hit' + i, t]) : [])],
          zero ? 'lamps-zero' : wrong ? 'wrong-pinhole' : kind)).hdr;
      }
      const a = await execute('actual'), b = await execute('reference'), wrong = await execute('reference', true), zero = await execute('actual', false, true);
      let maximum = 0, wrongPixels = 0, contribution = 0;
      for (let p = 0; p < N; p++) { let differs = false; for (let c = 0; c < 4; c++) {
        const at = p * 8 + c * 2, values = [a, b, wrong, zero].map(raw => decodeHalf(raw.readUInt16LE(at))); assert.ok(values.every(Number.isFinite));
        if (c === 3) continue; const [x, y, w, z] = values, tolerance = .004 + .004 * Math.abs(y);
        maximum = Math.max(maximum, Math.abs(x - y)); assert.ok(Math.abs(x - y) <= tolerance, `CPU-camera parity pixel ${p} channel ${c}`);
        differs ||= Math.abs(w - y) > tolerance; contribution = Math.max(contribution, Math.abs(x - z));
      } if (differs) wrongPixels++; }
      assert.ok(wrongPixels > 0, 'Wrong pinhole reference must fail the same tolerance'); assert.ok(contribution > .01, 'Line light contribution must be nonzero');
      await device.queue.onSubmittedWorkDone(); assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { role, params, width: W, height: H, triangleCount: 94800, nodeCount, compileMs, maximum, wrongPixels, contribution, errors,
        executionPassed: true, qualityAccepted: false, ordinaryAccepted: false, performanceAccepted: false,
        scope: 'Single-role dry Lab line-light optical parity against canonical CPU-camera code; no world-anchor, complete image or FPS acceptance.', pins };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      for (const r of resources.reverse()) try { r.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; try { device.destroy(); } catch (e) { cleanup.push(e); }
      let timer;
      try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Line fixture destruction deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      try { device.removeEventListener('uncapturederror', listener); } catch (e) { cleanup.push(e); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Line fixture cleanup failed');
    }
  });
  await save('report.json', JSON.stringify(report, null, 2)); return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
