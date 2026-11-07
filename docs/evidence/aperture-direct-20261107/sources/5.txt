import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { packApertureVisibilityFrame } from '../engine/render/aperture-visibility-frame.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 20, H = 12, VW = 13, VH = 9, EYE = 3;
const sha = b => createHash('sha256').update(b).digest('hex');
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
function cpuRays(lens) {
  const rays = new Float32Array(VW * VH * 4), origin = [lens[0] * .25, lens[1] * .25, 0];
  for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) {
    const d = unit([(x + .5 - VW / 2) / VH * Math.tan(Math.PI / 6), -(y + .5 - VH / 2) / VH * Math.tan(Math.PI / 6), 1]);
    rays.set(unit(d.map((v, i) => v * 4 - origin[i])), (y * VW + x) * 4);
  }
  return rays;
}
function referenceGraph(graph, range) {
  const files = {};
  for (const [file, code] of Object.entries(graph.files)) {
    assert.doesNotMatch(code, /@group\(3\)/);
    const main = range(code, 'directMain').text;
    const anchor = 'let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);';
    assert.equal(main.split(anchor).length, 2, file);
    // Only the entry's direction load changes. All lighting bodies stay canonical.
    files[file] = '@group(3) @binding(0) var<storage, read> qaCpuDirections: array<vec4f>;\n' + code.replace(main,
      main.replace(anchor, 'let rd = qaCpuDirections[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x) - u32(uEyeOffsetX())].xyz;'));
  }
  return { ...graph, files };
}

export async function runApertureDirect([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output), 'Require absolute Dawn index.js and NEW absolute output');
  await mkdir(output);
  const pins = {}, save = async (name, data) => {
    const b = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const evidence = new URL('../docs/evidence/aperture-visibility-20261107/gpu/', import.meta.url);
  const retainedReport = JSON.parse(await readFile(new URL('report.json', evidence), 'utf8'));
  const retained = async file => {
    const bytes = await readFile(new URL(file, evidence)), pin = retainedReport.pins[file];
    assert.ok(pin); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
  };
  const originalUniform = await retained('uniform.bin'), originalSpheres = await retained('spheres.bin');
  assert.deepEqual(retainedReport.inputRect, [EYE, 0, VW, VH]); assert.deepEqual(retainedReport.targetSize, [W, H]);
  const h = await loadRayTransport('glass'), builder = h.window.EngineDirectTransportBuilder;
  const ordinary = h.manifest.buildDirectTransportWGSL(h.ray, params);
  assert.equal(ordinary.manifest.bytesPerPixel, 16); assert.equal(Object.keys(ordinary.files).length, 5);
  const sampled = builder.createApertureDirectTransport(ordinary), reference = referenceGraph(ordinary, builder.functionRange);
  const graphs = { ordinary, sampled, reference };
  for (const [kind, graph] of Object.entries(graphs)) for (const [file, code] of Object.entries(graph.files)) await save(`${kind}-${file}`, code);
  const visibilitySources = Object.fromEntries(['trace', 'apertureVisibility'].map(id => [id, h.manifest.buildRayPassWGSL(h.ray, id, params)]));
  for (const [id, code] of Object.entries(visibilitySources)) await save(id + '.wgsl', code);
  await save('input-uniform.bin', originalUniform); await save('input-spheres.bin', originalSpheres);
  const fields = retainedReport.fieldOffsets;
  const set = (bytes, name, values) => { assert.ok(Object.hasOwn(fields, name)); values.forEach((v, i) => bytes.writeFloatLE(v, fields[name] + i * 4)); };
  const lightingUniform = Buffer.from(originalUniform);
  set(lightingUniform, 'playerLightPosIntensity', [0, .4, -.5, 1]);
  set(lightingUniform, 'playerLightColor', [1, .8, .6, 0]);
  set(lightingUniform, 'playerLightBeam', [0, 0, 1, -1]);
  // Disabled light/atmosphere paths still evaluate canonical sky directions.
  set(lightingUniform, 'sunDirIntensity', [0, 1, 0, 0]);
  set(lightingUniform, 'bodyCenterRadius', [0, -1000, 0, 1000]);
  set(lightingUniform, 'flags0', [0, 1, 0, 0]); set(lightingUniform, 'flags2', [1, 1, 0, 1]);
  await save('lighting-uniform.bin', lightingUniform);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter); assert.equal(adapter.info.isFallbackAdapter, false);
    assert.ok(adapter.limits.maxStorageTexturesPerShaderStage >= 7);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } }), resources = [], errors = [], cleanupErrors = [];
    let failure, result, closing = false;
    const onError = event => errors.push(String(event.error?.message ?? event.error));
    device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const own = resource => { resources.push(resource); return resource; };
      const buffer = (data, usage) => {
        const resource = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
        if (typeof data !== 'number') device.queue.writeBuffer(resource, 0, data); return resource;
      };
      const texture = format => own(device.createTexture({ size: [W, H], format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
      const bufferUsage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
      const sphereBuffer = buffer(originalSpheres, bufferUsage);
      const sceneBuffers = new Map([[1, sphereBuffer]]);
      for (const binding of [6, 7, 12, 16, 17]) {
        const data = await retained(`scene-binding${binding}.bin`); await save(`scene-binding${binding}.bin`, data);
        sceneBuffers.set(binding, buffer(data, bufferUsage));
      }
      const dummyBytes = await retained('dummy-texture.bin'); await save('dummy-texture.bin', dummyBytes);
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, dummyBytes, { bytesPerRow: 4 }, [1, 1]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(binding === 0 || sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
          : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const sceneGroup = uniform => {
        const u = buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        return device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
          resource: binding === 0 ? { buffer: u } : sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : dummy.createView() })) });
      };
      const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'];
      const primary = formats.map(texture), canonicalPrimary = formats.map(texture);
      const visibilityLayout = device.createBindGroupLayout({ entries: formats.map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        storageTexture: { format, access: 'write-only' } })) });
      const effectsLayout = device.createBindGroupLayout({ entries: [...formats.map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        storageTexture: { format, access: 'read-only' } })), { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } }] });
      const sampleLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] });
      const referenceLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
      const records = buffer(VW * VH * 16, bufferUsage), tileData = new Uint32Array([0, 0, VW, VH]);
      await save('tile.bin', tileData);
      const tile = buffer(tileData, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const continuationLayouts = {}, continuationGroups = {};
      for (const access of ['read', 'read_write']) {
        continuationLayouts[access] = device.createBindGroupLayout({ entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: access === 'read' ? 'read-only-storage' : 'storage' } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } }] });
        continuationGroups[access] = device.createBindGroup({ layout: continuationLayouts[access], entries: [{ binding: 0, resource: { buffer: records } }, { binding: 1, resource: { buffer: tile } }] });
      }
      const compileMs = {}, banks = {};
      async function compile(code, entryPoint, layouts, label) {
        const start = performance.now(), module = device.createShaderModule({ code });
        const info = await module.getCompilationInfo(); assert.deepEqual(info.messages.filter(m => m.type === 'error'), [], label);
        const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint } });
        compileMs[label] = performance.now() - start; return pipeline;
      }
      const visibility = {};
      for (const [id, code] of Object.entries(visibilitySources)) visibility[id] = await compile(code, id === 'trace' ? 'traceMain' : 'apertureVisibilityMain',
        id === 'trace' ? [g0, visibilityLayout] : [g0, visibilityLayout, sampleLayout], id);
      for (const [kind, graph] of Object.entries(graphs)) {
        banks[kind] = [];
        for (const [file, code] of Object.entries(graph.files)) {
          const access = /var<storage,\s*read> directStageRecords/.test(code) ? 'read' : 'read_write';
          banks[kind].push({ pipeline: await compile(code, 'directMain', [g0, effectsLayout, continuationLayouts[access],
            ...(kind === 'ordinary' ? [] : [kind === 'sampled' ? sampleLayout : referenceLayout])], `${kind}-${file}`), access });
        }
      }
      const poisonRecords = Buffer.alloc(VW * VH * 16);
      for (let i = 0; i < poisonRecords.length; i += 4) poisonRecords.writeUInt32LE(0x7fc0a111, i);
      const poisonHdr = Buffer.alloc(W * H * 8);
      for (let i = 0; i < poisonHdr.length; i += 2) poisonHdr.writeUInt16LE(0x7e11, i);
      const poisonPrimary = formats.map((_, p) => {
        const bytes = Buffer.alloc(W * H * (p ? 8 : 16));
        for (let i = 0; i < bytes.length; i += p ? 2 : 4) {
          if (p) bytes.writeUInt16LE(0x7e11, i); else bytes.writeUInt32LE(0x7fc0a111, i);
        }
        return bytes;
      });
      const readback = buffer(512 * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const recordReadback = buffer(VW * VH * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      async function readTexture(encoder, target, stride, name) {
        const row = Math.ceil(W * stride / 256) * 256;
        encoder.copyTextureToBuffer({ texture: target }, { buffer: readback, bytesPerRow: row }, [W, H]);
        device.queue.submit([encoder.finish()]); await readback.mapAsync(GPUMapMode.READ);
        let bytes;
        try { const mapped = Buffer.from(readback.getMappedRange()); bytes = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(mapped.subarray(y * row, y * row + W * stride)))); }
        finally { readback.unmap(); }
        await save(name, bytes); return bytes;
      }
      const visibilityGroup = targets => device.createBindGroup({ layout: visibilityLayout, entries: targets.map((t, binding) => ({ binding, resource: t.createView() })) });
      const outputRecords = [], retainedHdr = new Map(); let revealWitnesses = 0;
      for (const material of ['headlamp', 'emissive']) {
        const sphereData = Buffer.from(originalSpheres); if (material === 'emissive') sphereData.writeFloatLE(2, (16 + 9) * 4);
        device.queue.writeBuffer(sphereBuffer, 0, sphereData); await save(`${material}-spheres.bin`, sphereData);
        for (const c of [{ name: 'central', lens: [0, 0], enabled: true, mask: [1, 1, 1, 1] },
          { name: 'left', lens: [-1, 0], enabled: true, mask: [1, 1, 1, 1] },
          { name: 'right', lens: [1, 0], enabled: true, mask: [1, 1, 1, 1] },
          { name: 'disabled', lens: [0, 0], enabled: false, mask: [1, 1, 1, 1] },
          { name: 'zero', lens: [0, 0], enabled: true, mask: [0, 0, 0, 0] },
          { name: 'partial', lens: [1, 0], enabled: true, mask: [1, 0, 0, 1] }]) {
          const label = `${material}-${c.name}`, sample = packApertureVisibilityFrame({ lens: c.lens, enabled: c.enabled });
          const maskData = Uint32Array.from(c.mask); await save(label + '-sample.bin', sample); await save(label + '-mask.bin', maskData);
          const demand = own(device.createTexture({ size: [2, 2], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
          device.queue.writeTexture({ texture: demand }, maskData, { bytesPerRow: 8 }, [2, 2]);
          const group3 = device.createBindGroup({ layout: sampleLayout, entries: [
            { binding: 0, resource: { buffer: buffer(sample, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } }, { binding: 1, resource: demand.createView() }] });
          const normalScene = sceneGroup(lightingUniform);
          // Fresh actual sampled visibility; poisoned inactive pixels stay unread.
          primary.forEach((target, p) => device.queue.writeTexture({ texture: target }, poisonPrimary[p], { bytesPerRow: W * (p ? 8 : 16) }, [W, H]));
          let encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
          pass.setPipeline(visibility.apertureVisibility); pass.setBindGroup(0, normalScene); pass.setBindGroup(1, visibilityGroup(primary)); pass.setBindGroup(2, group3); pass.dispatchWorkgroups(2, 2); pass.end();
          const hit2 = await readTexture(encoder, primary[2], 8, label + '-hit2.bin');
          for (const plane of [0, 1, 3]) await readTexture(device.createCommandEncoder(), primary[plane], plane === 0 ? 16 : 8, `${label}-hit${plane}.bin`);
          const outputs = {};
          const runKinds = c.name === 'central' ? ['ordinary', 'sampled', 'reference'] : ['left', 'right'].includes(c.name)
            ? ['sampled', 'reference', ...(material === 'headlamp' && c.name === 'right' ? ['pinhole-control'] : [])] : ['sampled'];
          for (const kind of runKinds) {
            const targets = kind === 'ordinary' ? canonicalPrimary : primary;
            const target = texture('rgba16float'); device.queue.writeTexture({ texture: target }, poisonHdr, { bytesPerRow: W * 8 }, [W, H]);
            device.queue.writeBuffer(records, 0, poisonRecords);
            const frame = Buffer.from(lightingUniform);
            if (kind === 'reference') set(frame, 'camPosFov', [c.lens[0] * .25, c.lens[1] * .25, 0, 60]);
            await save(`${label}-${kind}-uniform.bin`, frame);
            const scene = sceneGroup(frame);
            let group = group3;
            if (kind === 'reference') {
              const directions = cpuRays(c.lens); await save(label + '-cpu-rays.bin', directions);
              group = device.createBindGroup({ layout: referenceLayout, entries: [{ binding: 0, resource: { buffer: buffer(directions, bufferUsage) } }] });
            }
            encoder = device.createCommandEncoder();
            if (kind === 'ordinary') {
              canonicalPrimary.forEach((t, p) => device.queue.writeTexture({ texture: t }, poisonPrimary[p], { bytesPerRow: W * (p ? 8 : 16) }, [W, H]));
              pass = encoder.beginComputePass(); pass.setPipeline(visibility.trace); pass.setBindGroup(0, scene); pass.setBindGroup(1, visibilityGroup(canonicalPrimary)); pass.dispatchWorkgroups(2, 2); pass.end();
            }
            const effects = device.createBindGroup({ layout: effectsLayout, entries: [...targets.map((t, binding) => ({ binding, resource: t.createView() })), { binding: 4, resource: target.createView() }] });
            for (const stage of banks[kind === 'pinhole-control' ? 'ordinary' : kind]) {
              pass = encoder.beginComputePass(); pass.setPipeline(stage.pipeline); pass.setBindGroup(0, scene); pass.setBindGroup(1, effects); pass.setBindGroup(2, continuationGroups[stage.access]);
              if (kind === 'sampled' || kind === 'reference') pass.setBindGroup(3, group);
              pass.dispatchWorkgroups(2, 2); pass.end();
            }
            const bytes = await readTexture(encoder, target, 8, `${label}-${kind}-hdr.bin`); outputs[kind] = bytes;
            const recordEncoder = device.createCommandEncoder();
            recordEncoder.copyBufferToBuffer(records, 0, recordReadback, 0, poisonRecords.length);
            device.queue.submit([recordEncoder.finish()]); await recordReadback.mapAsync(GPUMapMode.READ);
            let recordBytes;
            try { recordBytes = Buffer.from(recordReadback.getMappedRange().slice(0)); } finally { recordReadback.unmap(); }
            await save(`${label}-${kind}-records.bin`, recordBytes);
            for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) {
              const selected = c.enabled && (c.mask[Math.floor(y / 8) * 2 + Math.floor(x / 8)] & 1);
              const offset = (y * VW + x) * 16;
              if (!selected) assert.deepEqual(recordBytes.subarray(offset, offset + 16), poisonRecords.subarray(offset, offset + 16), `${label}: inactive record changed`);
              else for (let component = 0; component < 4; component++) assert.ok(Number.isFinite(recordBytes.readFloatLE(offset + component * 4)));
            }
            let selectedPixels = 0;
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
              const localX = x - EYE, inside = localX >= 0 && localX < VW && y < VH;
              const selected = inside && c.enabled && (c.mask[Math.floor(y / 8) * 2 + Math.floor(localX / 8)] & 1);
              const offset = (y * W + x) * 8;
              if (!selected) { assert.deepEqual(bytes.subarray(offset, offset + 8), poisonHdr.subarray(offset, offset + 8)); continue; }
              selectedPixels++;
              for (let channel = 0; channel < 4; channel++) assert.ok(Number.isFinite(decodeHalf(bytes.readUInt16LE(offset + channel * 2))));
              assert.equal(decodeHalf(bytes.readUInt16LE(offset + 6)), 1);
            }
            assert.equal(selectedPixels, c.name === 'partial' ? 69 : ['disabled', 'zero'].includes(c.name) ? 0 : 117);
          }
          if (outputs.ordinary) assert.deepEqual(outputs.sampled, outputs.ordinary, 'Central optical shading must be exact ordinary Direct');
          let maximumReferenceError = null;
          if (outputs.reference) {
            maximumReferenceError = 0;
            for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) for (let channel = 0; channel < 3; channel++) {
              const offset = (y * W + x + EYE) * 8 + channel * 2;
              const a = decodeHalf(outputs.sampled.readUInt16LE(offset)), b = decodeHalf(outputs.reference.readUInt16LE(offset));
              maximumReferenceError = Math.max(maximumReferenceError, Math.abs(a - b));
              assert.ok(Math.abs(a - b) <= .002 + .002 * Math.abs(b), `${label}: CPU-camera reference mismatch ${x},${y}/${channel}`);
            }
          }
          let pinholeControlRejectedPixels = 0;
          if (outputs['pinhole-control']) {
            for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) {
              let rejected = false;
              for (let channel = 0; channel < 3; channel++) {
                const offset = (y * W + x + EYE) * 8 + channel * 2;
                const wrong = decodeHalf(outputs['pinhole-control'].readUInt16LE(offset));
                const reference = decodeHalf(outputs.reference.readUInt16LE(offset));
                if (Math.abs(wrong - reference) > .002 + .002 * Math.abs(reference)) rejected = true;
              }
              if (rejected) pinholeControlRejectedPixels++;
            }
            assert.ok(pinholeControlRejectedPixels > 0, 'Wrong pinhole shading must fail the SAME CPU-camera tolerance');
          }
          if (c.name === 'right') {
            const pinhole = await retained('canonical-hit2.bin'); let revealed = 0;
            for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) {
              const offset = (y * W + x + EYE) * 8;
              if (decodeHalf(pinhole.readUInt16LE(offset + 6)) === 0 && decodeHalf(hit2.readUInt16LE(offset + 6)) === 1) {
                const rgb = [0, 1, 2].map(channel => decodeHalf(outputs.sampled.readUInt16LE(offset + channel * 2)));
                assert.ok(rgb.some(v => v > .01)); revealed++;
              }
            }
            assert.equal(revealed, 4); revealWitnesses += revealed;
          }
          retainedHdr.set(label, outputs.sampled); outputRecords.push({ material, ...c, maximumReferenceError,
            pinholeControlRejectedPixels, passed: true });
        }
      }
      assert.notDeepEqual(retainedHdr.get('headlamp-left'), retainedHdr.get('headlamp-right'));
      assert.equal(revealWitnesses, 8); assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      result = { executionPassed: true, params, targetSize: [W, H], inputRect: [EYE, 0, VW, VH], adapter: adapter.info.description,
        recordBytes: 16, records: outputRecords, revealWitnesses, compileMs, errors,
        reference: 'Unadapted five-stage Direct: only entry rd reads F32 CPU spherical-focus directions; nominal camera uniform shifted to lens origin. Physical light uniforms unchanged. Lab only; no world-anchor claim.',
        referenceTolerance: 'Absolute .002 plus relative .002 for CPU/GPU camera rounding and f16 output; central ordinary comparison remains byte-exact.',
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Controlled sampled sphere visibility plus five-stage Direct HDR; no full DOF, automatic demand, late raster, native runtime or FPS acceptance' };
    } catch (error) { failure = error; }
    finally {
      for (const resource of resources) try { resource.destroy(); } catch (error) { cleanupErrors.push(error); }
      closing = true; let destroyed = false;
      try { device.destroy(); destroyed = true; } catch (error) { cleanupErrors.push(error); }
      if (destroyed) { let timer;
        try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Device destruction deadline exceeded')), 2000); })]); }
        catch (error) { cleanupErrors.push(error); } finally { clearTimeout(timer); }
      }
      try { device.removeEventListener('uncapturederror', onError); } catch (error) { cleanupErrors.push(error); }
    }
    if (failure || cleanupErrors.length) throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], 'Aperture Direct fixture failed');
    assert.deepEqual(errors, []); return { ...result, cleanupErrors: [] };
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: report.executionPassed, cases: report.records.length, revealWitnesses: report.revealWitnesses, errors: report.errors }));
  return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  runApertureDirect(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
