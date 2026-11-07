import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { packApertureVisibilityFrame } from '../engine/render/aperture-visibility-frame.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

const W = 20, H = 12, VW = 13, VH = 9, EYE = 3;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false, globalRelief: false };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const unit = v => { const length = Math.hypot(...v); return v.map(x => x / length); };
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

// Independent double-precision geometric reference, not shader emulation.
function sphereOracle(x, y, lens, spheres) {
  const ideal = unit([(x + .5 - VW / 2) / VH * Math.tan(Math.PI / 6),
    -(y + .5 - VH / 2) / VH * Math.tan(Math.PI / 6), 1]);
  const origin = [lens[0] * .25, lens[1] * .25, 0];
  const direction = unit(ideal.map((v, i) => v * 4 - origin[i]));
  let distance = Infinity, id = -1;
  spheres.forEach((sphere, index) => {
    const oc = origin.map((v, i) => v - sphere.center[i]);
    const b = dot(oc, direction), c = dot(oc, oc) - sphere.radius ** 2, disc = b * b - c;
    if (disc < 0) return;
    const first = -b - Math.sqrt(disc), second = -b + Math.sqrt(disc);
    const t = first >= 0 ? first : second;
    if (t > 0 && t < distance) { distance = t; id = index; }
  });
  if (id < 0) return { id, distance: -1, normal: [0, 0, 0] };
  return { id, distance, normal: unit(origin.map((v, i) => v + distance * direction[i] - spheres[id].center[i])) };
}

export async function runApertureVisibility([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output), 'Require absolute Dawn index.js and NEW absolute output');
  await mkdir(output);
  const pins = {};
  const save = async (name, data) => {
    const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: hash(bytes) };
  };
  const { ray, manifest, window } = await loadRayTransport('glass');
  const sources = Object.fromEntries(['trace', 'apertureVisibility'].map(id => [id, manifest.buildRayPassWGSL(ray, id, params)]));
  for (const [id, code] of Object.entries(sources)) await save(id + '.wgsl', code);
  const masked = window.EngineWgslModuleSelector.maskStageComments(sources.apertureVisibility);
  const header = /struct FrameUniforms\s*\{([^}]+)\}/.exec(masked)?.[1]; assert.ok(header);
  const fields = [...header.matchAll(/(\w+)\s*:\s*vec4f\s*,/g)].map(m => m[1]);
  assert.equal(fields.length, 31); assert.equal(header.replace(/\w+\s*:\s*vec4f\s*,/g, '').trim(), '');
  const uniforms = new Float32Array(128);
  const put = (name, values) => { const slot = fields.indexOf(name); assert.ok(slot >= 0); uniforms.set(values, slot * 4); };
  put('resolutionEyeTime', [VW, VH, EYE, 0]); put('camPosFov', [0, 0, 0, 60]);
  put('camAnglesApertureFocus', [0, 0, .5, 4]); put('params0', [0, 0, 0, 2]);
  put('cameraForward', [0, 0, 1, 0]); put('cameraRight', [1, 0, 0, 0]); put('cameraUp', [0, 1, 0, 0]);
  put('prevCamRight', [1, 0, 0, -1]);
  const sphereWords = new Float32Array(32 * 16);
  sphereWords.set([-.22, -.08, 2.1, .42, .75, .125, .25, .25, .5, 0, 0, 0]);
  sphereWords.set([.42, .18, 3.1, .5, .125, .75, .5, .5, .25, 0, 0, 0], 16);
  const spheres = [0, 1].map(id => ({ center: Array.from(sphereWords.slice(id * 16, id * 16 + 3)),
    radius: sphereWords[id * 16 + 3], color: Array.from(sphereWords.slice(id * 16 + 4, id * 16 + 7)),
    reflectivity: sphereWords[id * 16 + 7], roughness: sphereWords[id * 16 + 8] }));
  await save('uniform.bin', uniforms); await save('spheres.bin', sphereWords);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter); assert.equal(adapter.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = [], cleanupErrors = [];
    let closing = false, failure, result;
    const onError = event => errors.push(String(event.error?.message ?? event.error));
    device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const buffer = (data, usage) => {
        const bytes = typeof data === 'number' ? data : data.byteLength;
        const resource = device.createBuffer({ size: bytes, usage }); owned.push(resource);
        if (typeof data !== 'number') device.queue.writeBuffer(resource, 0, data);
        return resource;
      };
      const texture = (format, width = W, height = H) => {
        const resource = device.createTexture({ size: [width, height], format,
          usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
        owned.push(resource); return resource;
      };
      const sceneBuffers = new Map([[0, buffer(uniforms, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)],
        [1, buffer(sphereWords, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)]]);
      for (const [binding, size] of [[6, 96], [7, 256], [12, 48], [16, 64], [17, 128]]) {
        const data = new Uint8Array(size); await save(`scene-binding${binding}.bin`, data);
        sceneBuffers.set(binding, buffer(data, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST));
      }
      const dummy = texture('rgba8unorm', 1, 1);
      device.queue.writeTexture({ texture: dummy }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
      await save('dummy-texture.bin', new Uint8Array([255, 255, 255, 255]));
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
          : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'];
      const g1 = device.createBindGroupLayout({ entries: formats.map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        storageTexture: { access: 'write-only', format } })) });
      const g2 = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
      ] });
      const sceneGroup = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
        resource: sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : dummy.createView() })) });
      const pipelines = {}, compileMs = {};
      for (const [id, code] of Object.entries(sources)) {
        const started = performance.now(), module = device.createShaderModule({ code });
        const info = await module.getCompilationInfo(); assert.deepEqual(info.messages.filter(m => m.type === 'error'), []);
        pipelines[id] = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: id === 'trace' ? [g0, g1] : [g0, g1, g2] }),
          compute: { module, entryPoint: id === 'trace' ? 'traceMain' : 'apertureVisibilityMain' } });
        compileMs[id] = performance.now() - started;
      }
      const sets = { trace: formats.map(format => texture(format)), apertureVisibility: formats.map(format => texture(format)) };
      const targetGroups = Object.fromEntries(Object.entries(sets).map(([id, targets]) => [id, device.createBindGroup({ layout: g1,
        entries: targets.map((t, binding) => ({ binding, resource: t.createView() })) })]));
      const strides = [16, 8, 8, 8], rows = strides.map(s => Math.ceil(W * s / 256) * 256);
      const reads = rows.map(row => buffer(row * H, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST));
      const poisons = strides.map((stride, plane) => {
        const bytes = Buffer.alloc(W * H * stride);
        for (let i = 0; i < bytes.length; i += plane === 0 ? 4 : 2) {
          if (plane === 0) bytes.writeUInt32LE(0x7fc0a111, i); else bytes.writeUInt16LE(0x7e11, i);
        }
        return bytes;
      });
      const cases = [
        { name: 'canonical', kind: 'trace', lens: [0, 0], mask: [1, 1, 1, 1], enabled: true },
        { name: 'central', lens: [0, 0], mask: [1, 1, 1, 1], enabled: true },
        { name: 'disabled', lens: [0, 0], mask: [1, 1, 1, 1], enabled: false },
        { name: 'mask-zero', lens: [0, 0], mask: [0, 0, 0, 0], enabled: true },
        { name: 'mask-size', lens: [0, 0], mask: [1, 1], maskSize: [1, 2], enabled: true },
        { name: 'lens-left', lens: [-1, 0], mask: [1, 1, 1, 1], enabled: true },
        { name: 'lens-right', lens: [1, 0], mask: [1, 1, 1, 1], enabled: true },
        { name: 'selected-partial', lens: [1, 0], mask: [1, 0, 0, 1], enabled: true },
        { name: 'omitted', lens: [0, 0], mask: [1, 1, 1, 1], enabled: true, omitted: true },
      ];
      const records = [], retained = new Map();
      for (const c of cases) {
        const kind = c.kind ?? 'apertureVisibility', targets = sets[kind];
        for (let p = 0; p < 4; p++) device.queue.writeTexture({ texture: targets[p] }, poisons[p], { bytesPerRow: W * strides[p] }, [W, H]);
        const sample = packApertureVisibilityFrame({ lens: c.lens, enabled: c.enabled });
        const maskSize = c.maskSize ?? [2, 2], maskWords = Uint32Array.from(c.mask);
        await save(c.name + '-sample.bin', sample); await save(c.name + '-mask.bin', maskWords);
        const sampleBuffer = buffer(sample, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        // R32Uint is sampled only; no nonportable storage-format feature.
        const demand = device.createTexture({ size: maskSize, format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); owned.push(demand);
        device.queue.writeTexture({ texture: demand }, maskWords, { bytesPerRow: maskSize[0] * 4 }, maskSize);
        const sampleGroup = device.createBindGroup({ layout: g2, entries: [{ binding: 0, resource: { buffer: sampleBuffer } }, { binding: 1, resource: demand.createView() }] });
        const encoder = device.createCommandEncoder();
        if (!c.omitted) {
          const pass = encoder.beginComputePass(); pass.setPipeline(pipelines[kind]);
          pass.setBindGroup(0, sceneGroup); pass.setBindGroup(1, targetGroups[kind]);
          if (kind !== 'trace') pass.setBindGroup(2, sampleGroup);
          pass.dispatchWorkgroups(2, 2); pass.end();
        }
        for (let p = 0; p < 4; p++) encoder.copyTextureToBuffer({ texture: targets[p] }, { buffer: reads[p], bytesPerRow: rows[p] }, [W, H]);
        device.queue.submit([encoder.finish()]);
        const outputs = [];
        for (let p = 0; p < 4; p++) {
          await reads[p].mapAsync(GPUMapMode.READ);
          let bytes;
          try { const mapped = Buffer.from(reads[p].getMappedRange()); bytes = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(mapped.subarray(y * rows[p], y * rows[p] + W * strides[p])))); }
          finally { reads[p].unmap(); }
          outputs.push(bytes); await save(`${c.name}-hit${p}.bin`, bytes);
        }
        let written = 0, hits = 0, misses = 0; const objectCounts = [0, 0];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const lx = x - EYE, inside = lx >= 0 && lx < VW && y < VH;
          const selected = inside && !c.omitted && c.enabled && !c.maskSize && (c.mask[Math.floor(y / 8) * 2 + Math.floor(lx / 8)] & 1) !== 0;
          const expectedWrite = kind === 'trace' ? inside : selected;
          const pixel = y * W + x;
          if (!expectedWrite) {
            for (let p = 0; p < 4; p++) assert.deepEqual(outputs[p].subarray(pixel * strides[p], (pixel + 1) * strides[p]), poisons[p].subarray(pixel * strides[p], (pixel + 1) * strides[p]), `${c.name}: outside/omitted ${x},${y}/${p}`);
            continue;
          }
          written++;
          const oracle = sphereOracle(lx, y, kind === 'trace' ? [0, 0] : c.lens, spheres);
          const actual = outputs.map((b, p) => Array.from({ length: 4 }, (_, channel) => p === 0 ? b.readFloatLE(pixel * 16 + channel * 4) : decodeHalf(b.readUInt16LE(pixel * 8 + channel * 2))));
          actual.flat().forEach(v => assert.ok(Number.isFinite(v), `${c.name}: nonfinite output`));
          assert.equal(actual[2][3], oracle.id, `${c.name}: sphere ID ${lx},${y}`);
          assert.ok(Math.abs(actual[0][3] - oracle.distance) < .001, `${c.name}: distance ${lx},${y}`);
          oracle.normal.forEach((v, i) => assert.ok(Math.abs(actual[0][i] - v) < .002, `${c.name}: normal`));
          if (oracle.id < 0) { misses++; assert.deepEqual(actual[1], [0, 0, 0, 0]); assert.deepEqual(actual[2], [0, 0, 0, -1]); }
          else {
            hits++; objectCounts[oracle.id]++;
            const s = spheres[oracle.id]; s.color.forEach((v, i) => assert.equal(actual[1][i], v));
            assert.equal(actual[1][3], s.reflectivity); assert.deepEqual(actual[2], [s.roughness, 0, 0, oracle.id]);
          }
          assert.deepEqual(actual[3], [0, 0, 0, 0]);
        }
        retained.set(c.name, outputs); records.push({ ...c, maskSize, written, hits, misses, objectCounts, passed: true });
      }
      retained.get('central').forEach((b, p) => assert.deepEqual(b, retained.get('canonical')[p]));
      assert.notDeepEqual(retained.get('lens-left')[0], retained.get('lens-right')[0]);
      const revealedPixels = {};
      for (const name of ['lens-left', 'lens-right']) {
        let count = 0;
        for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) {
          const byte = ((y * W + x + EYE) * 4 + 3) * 2;
          const pinholeId = decodeHalf(retained.get('canonical')[2].readUInt16LE(byte));
          const opticalId = decodeHalf(retained.get(name)[2].readUInt16LE(byte));
          if (pinholeId === 0 && opticalId === 1) count++;
        }
        revealedPixels[name] = count;
      }
      assert.ok(Object.values(revealedPixels).some(n => n > 0), 'Lens samples must reveal real geometry occluded in the ordinary primary');
      const center = records.find(c => c.name === 'central');
      assert.equal(center.written, VW * VH); assert.ok(center.hits > 0 && center.misses > 0); center.objectCounts.forEach(n => assert.ok(n > 0));
      assert.equal(records.find(c => c.name === 'selected-partial').written, 64 + 5);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      result = { executionPassed: true, adapter: adapter.info.description, params, targetSize: [W, H], inputRect: [EYE, 0, VW, VH],
        uniformBytes: fields.length * 16, allocatedUniformBytes: uniforms.byteLength, fieldOffsets: Object.fromEntries(fields.map((name, i) => [name, i * 16])),
        spheres, compileMs, records, revealedPixels, errors, oracleTolerance: { distance: .001, normal: .002 },
        sourceHashes: Object.fromEntries(Object.entries(sources).map(([id, code]) => [id, hash(code)])),
        shadedHdrAccepted: false, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual primary/aperture sphere visibility and four-plane ABI diagnostic only; no shaded HDR, full DOF, native runtime or FPS acceptance' };
    } catch (error) { failure = error; }
    finally {
      for (const resource of owned) try { resource.destroy(); } catch (error) { cleanupErrors.push(error); }
      closing = true; let destroyed = false;
      try { device.destroy(); destroyed = true; } catch (error) { cleanupErrors.push(error); }
      if (destroyed) {
        let timer;
        try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Device destruction deadline exceeded')), 2000); })]); }
        catch (error) { cleanupErrors.push(error); } finally { clearTimeout(timer); }
      }
      try { device.removeEventListener('uncapturederror', onError); } catch (error) { cleanupErrors.push(error); }
    }
    if (failure || cleanupErrors.length) throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], 'Aperture visibility fixture failed');
    assert.deepEqual(errors, []); return { ...result, cleanupErrors: [] };
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: report.executionPassed, cases: report.records.length, errors: report.errors }));
  return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  runApertureVisibility(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
