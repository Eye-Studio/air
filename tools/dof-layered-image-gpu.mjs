import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildDofGatherImageFixture } from './dof-gather-image-gpu.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { packDofPrefilterFrame } from '../engine/render/dof-prefilter-frame.mjs';
import { packDofGatherFrame } from '../engine/render/dof-gather-frame.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

function encodePositiveHalf(value) {
  if (value === 0) return 0;
  const exponent = Math.floor(Math.log2(value));
  assert.ok(exponent >= -14 && exponent <= 15);
  let mantissa = Math.round((value / 2 ** exponent - 1) * 1024), bits = (exponent + 15) * 1024;
  if (mantissa === 1024) { bits += 1024; mantissa = 0; }
  return bits + mantissa;
}

async function main([modulePath, output, variant = 'baseline']) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  assert.ok(['baseline', 'binned', 'disc', 'area'].includes(variant));
  const fixture = await buildDofGatherImageFixture(), { ray } = await loadRayTransport('glass');
  const sources = {
    prefilter: ray.createRayDofLayerPrefilterWGSL(), reduce: ray.createRayDofReduceWGSL(),
    gather: variant === 'area' ? ray.createRayDofAreaGatherWGSL() : variant === 'disc' ? ray.createRayDofDiscGatherWGSL() : variant === 'binned' ? ray.createRayDofBinnedGatherWGSL() : ray.createRayDofGatherWGSL(), composite: ray.createRayDofCompositeWGSL(),
  };
  for (const [name, source] of Object.entries(sources)) await writeFile(join(output, name + '.wgsl'), source);
  const { width, height } = fixture, w = Math.ceil(width / 2), h = Math.ceil(height / 2), levels = Math.min(6, 1 + Math.floor(Math.log2(Math.max(w, h))));
  const packet = packDofPrefilterFrame({ sourceSize: [width, height], targetSize: [w, h], inputRect: [0, 0, width, height], outputRect: [0, 0, w, h], apertureDiameter: .4, focusDistance: 2, fovScale: Math.tan(Math.PI / 6), renderHeight: height });
  await writeFile(join(output, 'frame.bin'), packet);
  const colors = Uint16Array.from(fixture.textures[1].data, encodePositiveHalf);
  await writeFile(join(output, 'input-color.bin'), colors); await writeFile(join(output, 'input-depth.bin'), fixture.textures[0].data);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const pipelines = {};
      for (const [name, source] of Object.entries(sources)) {
        const module = device.createShaderModule({ code: source }), messages = (await module.getCompilationInfo()).messages;
        assert.ok(!messages.some(m => m.type === 'error'), `${name}: ${JSON.stringify(messages)}`);
        let layout = 'auto';
        if (name === 'prefilter') {
          const bindings = device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 48 } },
            { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
            { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
            ...[3, 4, 5, 6].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } })),
          ] });
          layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
        }
        pipelines[name] = await device.createComputePipelineAsync({ layout, compute: { module, entryPoint: `dof${name[0].toUpperCase() + name.slice(1)}Main` } });
      }
      const texture = (size, format, usage, mipLevelCount = 1) => { const t = device.createTexture({ size, format, usage, mipLevelCount }); owned.push(t); return t; };
      const buffer = (size, usage) => { const b = device.createBuffer({ size, usage }); owned.push(b); return b; };
      const depth = texture([width, height], 'rgba32float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      const color = texture([width, height], 'rgba16float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      device.queue.writeTexture({ texture: depth }, fixture.textures[0].data, { bytesPerRow: width * 16 }, [width, height]);
      device.queue.writeTexture({ texture: color }, colors, { bytesPerRow: width * 8 }, [width, height]);
      const layers = Array.from({ length: 4 }, () => texture([w, h], 'rgba16float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING, levels));
      const blurred = Array.from({ length: 2 }, () => texture([w, h], 'rgba16float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST));
      const target = texture([width, height], 'rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST);
      const frame = buffer(48, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), gatherFrame = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const read = buffer(width * height * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      device.queue.writeBuffer(frame, 0, packet);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      const group = (pipeline, resources) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) });
      const single = (t, level = 0) => t.createView({ baseMipLevel: level, mipLevelCount: 1 });
      const prefilter = group(pipelines.prefilter, [{ buffer: frame }, depth.createView(), color.createView(), single(layers[0]), single(layers[1]), single(layers[3]), single(layers[2])]);
      const reductions = Array.from({ length: levels - 1 }, (_, i) => group(pipelines.reduce, [...layers.map(t => single(t, i)), ...layers.map(t => single(t, i + 1))]));
      const gather = group(pipelines.gather, [{ buffer: gatherFrame }, layers[0].createView(), layers[1].createView(), layers[3].createView(), sampler, ...blurred.map(t => t.createView())]);
      const composite = group(pipelines.composite, [{ buffer: frame }, depth.createView(), color.createView(), ...blurred.map(t => t.createView()), layers[2].createView(), sampler, target.createView()]);
      const panels = [Array.from(colors, decodeHalf)], modes = [];
      for (const mode of [1, 2, 3]) {
        device.queue.writeBuffer(gatherFrame, 0, packDofGatherFrame({ size: [w, h], mode, seed: 0 }));
        const poison = new Uint16Array(width * height * 4).fill(0x7e00);
        device.queue.writeTexture({ texture: target }, poison, { bytesPerRow: width * 8 }, [width, height]);
        for (const omit of [true, false]) {
          const encoder = device.createCommandEncoder();
          const dispatch = (pipeline, bindings, x, y) => { const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, bindings); pass.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8)); pass.end(); };
          if (!omit) {
            dispatch(pipelines.prefilter, prefilter, w, h);
            reductions.forEach((bindings, i) => dispatch(pipelines.reduce, bindings, Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
            dispatch(pipelines.gather, gather, w, h); dispatch(pipelines.composite, composite, width, height);
          }
          encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: width * 8 }, [width, height]);
          device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
          const bytes = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
          const words = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
          if (omit) { assert.ok(words.every(v => v === 0x7e00)); continue; }
          const values = Array.from(words, decodeHalf);
          assert.ok(values.every((v, i) => Number.isFinite(v) && (i % 4 === 3 ? v === 1 : v >= 0 && v <= 32)));
          await writeFile(join(output, `mode${mode}.bin`), bytes); panels.push(values); modes.push({ mode, finite: true, originalAlphaPreserved: true, omittedDispatchPoison: true });
        }
      }
      const scale = 3, png = new PNG({ width: width * 4 * scale, height: height * scale });
      for (let m = 0; m < 4; m++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const out = ((y * scale + dy) * png.width + (m * width + x) * scale + dx) * 4, index = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) { const value = panels[m][index + c]; png.data[out + c] = Math.round(255 * Math.pow(value / (1 + value), 1 / 2.2)); }
        png.data[out + 3] = 255;
      }
      await writeFile(join(output, 'layered-panels.png'), PNG.sync.write(png));
      // A faint HDR foreground contribution must not be multiplied by alpha twice.
      const focusedDepth = new Float32Array(width * height * 4), focusedColor = new Uint16Array(width * height * 4);
      for (let i = 0; i < width * height; i++) { focusedDepth[i * 4 + 3] = 2; focusedColor.set([0x3800, 0x3400, 0x3000, 0x3600], i * 4); }
      device.queue.writeTexture({ texture: depth }, focusedDepth, { bytesPerRow: width * 16 }, [width, height]);
      device.queue.writeTexture({ texture: color }, focusedColor, { bytesPerRow: width * 8 }, [width, height]);
      const faint = new Uint16Array(w * h * 4);
      for (let i = 0; i < w * h; i++) faint.set([0x2800, 0, 0, 0x0010], i * 4);
      device.queue.writeTexture({ texture: blurred[0] }, faint, { bytesPerRow: w * 8 }, [w, h]);
      const faintEncoder = device.createCommandEncoder(), faintPass = faintEncoder.beginComputePass();
      faintPass.setPipeline(pipelines.composite); faintPass.setBindGroup(0, composite); faintPass.dispatchWorkgroups(width / 8, height / 8); faintPass.end();
      faintEncoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: width * 8 }, [width, height]);
      device.queue.submit([faintEncoder.finish()]); await read.mapAsync(GPUMapMode.READ);
      const faintBytes = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
      await writeFile(join(output, 'faint-coverage.bin'), faintBytes);
      for (let i = 0; i < width * height; i++) {
        const value = Array.from({ length: 4 }, (_, c) => decodeHalf(faintBytes.readUInt16LE(i * 8 + c * 2)));
        const a = decodeHalf(0x0010), reference = [.5 * (1 - a) + .03125, .25 * (1 - a), .125 * (1 - a), .375];
        reference.forEach((v, c) => assert.ok(Math.abs(value[c] - v) < .0005));
        assert.equal(value[3], .375);
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { passed: true, variant, scope: 'Standalone complete layered DOF image execution; image quality and game integration require separate acceptance', width, height, levels, modes, faintCoverageHdr: true, fractionalOriginalAlpha: .375, sourceSha256: Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')])), adapter: adapter.info.description, errors };
    } finally { owned.forEach(r => r.destroy()); closing = true; device.destroy(); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
