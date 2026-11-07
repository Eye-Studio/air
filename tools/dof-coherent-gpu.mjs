import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { packDofPrefilterFrame } from '../engine/render/dof-prefilter-frame.mjs';
import { packDofGatherFrame } from '../engine/render/dof-gather-frame.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

const W = 128, H = 80, w = W / 2, h = H / 2, levels = 6;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function moments(bytes, channel) {
  let mass = 0, mx = 0, my = 0;
  for (let p = 0; p < w * h; p++) {
    const v = decodeHalf(bytes.readUInt16LE(p * 8 + channel * 2));
    assert.ok(Number.isFinite(v) && v >= 0); mass += v; mx += v * (p % w); my += v * Math.floor(p / w);
  }
  let second = 0;
  const center = [mx / mass, my / mass];
  for (let p = 0; p < w * h; p++) {
    const v = decodeHalf(bytes.readUInt16LE(p * 8 + channel * 2));
    second += v * ((p % w - center[0]) ** 2 + (Math.floor(p / w) - center[1]) ** 2);
  }
  return { mass, center, second: second / mass };
}
async function main([modulePath, output, variant = 'coherent', suite = 'basic']) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  assert.ok(['coherent', 'unrolled', 'tiled', 'split'].includes(variant));
  const splitVariant = variant === 'split';
  assert.ok(['basic', 'extended'].includes(suite));
  const phaseCount = suite === 'extended' ? 16 : 4;
  const smallRadii = suite === 'extended' ? [.5002, 2, 4, 5, 5.99, 6.01, 7, 8, 12, 24] : [2, .5002];
  const { ray } = await loadRayTransport('glass');
  // Cost-rejected candidates are retained fixtures, not shipping factories.
  const gatherSource = variant === 'split' ? ray.createRayDofSplitGatherWGSL() : variant === 'coherent' ? ray.createRayDofCoherentGatherWGSL()
    : await readFile(new URL(`../docs/evidence/dof-${variant}-mixed-20261107/coherent-gather.wgsl`, import.meta.url), 'utf8');
  const variants = {
    old: { prefilter: ray.createRayDofLayerPrefilterWGSL(), reduce: ray.createRayDofReduceWGSL(), gather: ray.createRayDofAreaGatherWGSL() },
    coherent: { prefilter: ray.createRayDofCoherentPrefilterWGSL(), reduce: ray.createRayDofCoherentReduceWGSL(), gather: gatherSource },
  };
  if (variant === 'split') {
    variants.coherent.coarseGather = ray.createRayDofSplitCoarseGatherWGSL();
    variants.coherent.reconstruct = ray.createRayDofSplitReconstructWGSL();
  }
  const sources = {}, pins = [];
  const save = async (file, data) => { const bytes = Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length);
    await writeFile(join(output, file), bytes, { flag: 'wx' }); pins.push({ file, bytes: bytes.length, sha256: sha(bytes) }); };
  for (const [variant, stages] of Object.entries(variants)) for (const [stage, source] of Object.entries(stages)) {
    const id = `${variant}-${stage}`; sources[id] = sha(source); await save(id + '.wgsl', Buffer.from(source));
  }
  const packet = packDofPrefilterFrame({ sourceSize: [W, H], targetSize: [w, h], inputRect: [0, 0, W, H],
    outputRect: [0, 0, w, h], apertureDiameter: 1, focusDistance: 2, fovScale: Math.tan(Math.PI / 6), renderHeight: H });
  await save('frame.bin', packet);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = [], results = []; let closing = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push('Device lost: ' + info.message); });
    device.pushErrorScope('validation');
    const own = r => { owned.push(r); return r; };
    const tex = (format, size, mipLevelCount = 1) => own(device.createTexture({ size, mipLevelCount, format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const buf = size => own(device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    const single = (t, baseMipLevel = 0) => t.createView({ baseMipLevel, mipLevelCount: 1 });
    const groups = (pipeline, resources) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) });
    try {
      const depth = tex('rgba32float', [W, H]), color = tex('rgba16float', [W, H]);
      const frame = buf(48), gatherFrame = buf(16);
      device.queue.writeBuffer(frame, 0, packet); device.queue.writeBuffer(gatherFrame, 0, packDofGatherFrame({ size: [w, h], mode: 3 }));
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      const read = own(device.createBuffer({ size: w * h * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      const banks = {};
      for (const [variant, stages] of Object.entries(variants)) {
        const pipelines = {};
        for (const [stage, source] of Object.entries(stages)) {
          const module = device.createShaderModule({ code: source });
          const info = await module.getCompilationInfo(); assert.deepEqual(info.messages.filter(m => m.type === 'error').map(m => m.message), [], stage);
          let layout = 'auto';
          if (stage === 'prefilter') layout = device.createPipelineLayout({ bindGroupLayouts: [device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 48 } },
            { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
            { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
            ...[3, 4, 5, 6].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: variant === 'coherent' && binding === 5 ? 'rgba32float' : 'rgba16float' } })),
          ] })] });
          if (variant === 'coherent' && stage !== 'prefilter' && stage !== 'reconstruct') {
            const entries = stage !== 'reduce' ? [
              { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 48 } },
              { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
              { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
              ...[3, 4].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } })),
              ...(splitVariant ? [5, 6].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } })) : []),
            ] : [
              ...[0, 1, 2, 3].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: binding === 3 ? 'unfilterable-float' : 'float' } })),
              ...[4, 5, 6, 7].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: binding === 7 ? 'rgba32float' : 'rgba16float' } })),
            ];
            layout = device.createPipelineLayout({ bindGroupLayouts: [device.createBindGroupLayout({ entries })] });
          }
          pipelines[stage] = await device.createComputePipelineAsync({ layout, compute: { module, entryPoint: `dof${stage[0].toUpperCase() + stage.slice(1)}Main` } });
        }
        const layers = Array.from({ length: 4 }, (_, i) => tex(variant === 'coherent' && i === 3 ? 'rgba32float' : 'rgba16float', [w, h], levels));
        const blurred = Array.from({ length: 2 }, () => tex('rgba16float', [w, h]));
        const split = pipelines.reconstruct ? {
          fine: Array.from({ length: 2 }, () => tex('rgba16float', [w, h])),
          coarse: Array.from({ length: 2 }, () => tex('rgba16float', [Math.ceil(w / 2), Math.ceil(h / 2)])),
        } : null;
        banks[variant] = { pipelines, layers, blurred,
          prefilter: groups(pipelines.prefilter, [{ buffer: frame }, depth.createView(), color.createView(), single(layers[0]), single(layers[1]), single(layers[3]), single(layers[2])]),
          reduce: Array.from({ length: levels - 1 }, (_, i) => groups(pipelines.reduce, [...layers.map(t => single(t, i)), ...layers.map(t => single(t, i + 1))])),
          gather: groups(pipelines.gather, variant === 'old'
            ? [{ buffer: gatherFrame }, layers[0].createView(), layers[1].createView(), layers[3].createView(), sampler, ...blurred.map(t => t.createView())]
            : [{ buffer: frame }, color.createView(), layers[3].createView(), ...(split ? [...split.fine, ...split.coarse] : blurred).map(t => t.createView())]),
          reconstruct: split ? groups(pipelines.reconstruct, [{ buffer: frame }, ...[...split.fine, ...split.coarse].map(t => t.createView()), sampler, ...blurred.map(t => t.createView())]) : null,
          coarseGather: split ? groups(pipelines.coarseGather, [{ buffer: frame }, color.createView(), layers[3].createView(), ...[...split.fine, ...split.coarse].map(t => t.createView())]) : null,
        };
      }
      for (const kind of ['near', 'far']) for (let phase = 0; phase < phaseCount; phase++) for (const mixed of [false, true]) for (const smallRadius of smallRadii) {
        const phaseWidth = suite === 'extended' ? 4 : 2;
        const px = 60 + phase % phaseWidth, py = 40 + Math.floor(phase / phaseWidth), other = phase ^ 1;
        const bx = 60 + other % phaseWidth, by = 40 + Math.floor(other / phaseWidth);
        const depths = new Float32Array(W * H * 4), colors = new Uint16Array(W * H * 4);
        for (let p = 0; p < W * H; p++) { depths[p * 4 + 3] = 2; colors[p * 4 + 3] = 0x3600; }
        for (const [x, y, radius, channel] of [[px, py, smallRadius, 0], [bx, by, mixed ? 24 : 2, 2]]) {
          const uv = [(x + .5 - W / 2) / H, (y + .5 - H / 2) / H], fov = Math.tan(Math.PI / 6);
          const cosine = 1 / Math.sqrt(1 + (uv[0] ** 2 + uv[1] ** 2) * fov ** 2);
          depths[(y * W + x) * 4 + 3] = 1 / (.5 + (kind === 'near' ? 1 : -1) * 2 * radius * cosine / (H / fov));
          colors[(y * W + x) * 4 + channel] = channel === 0 && smallRadius < 1 ? 0x6c00 : 0x4800;
        }
        const label = `${kind}-phase${phase}-${mixed ? 'mixed' : 'same'}-${suite === 'extended' ? 'r' + String(smallRadius).replace('.', 'p') : smallRadius < 1 ? 'faint' : 'normal'}`;
        await save(label + '-depth.bin', depths); await save(label + '-color.bin', colors);
        device.queue.writeTexture({ texture: depth }, depths, { bytesPerRow: W * 16 }, [W, H]);
        device.queue.writeTexture({ texture: color }, colors, { bytesPerRow: W * 8 }, [W, H]);
        for (const [variant, bank] of Object.entries(banks)) {
          const encoder = device.createCommandEncoder();
          const dispatch = (stage, group, width, height) => { const pass = encoder.beginComputePass(); pass.setPipeline(bank.pipelines[stage]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8)); pass.end(); };
          dispatch('prefilter', bank.prefilter, w, h);
          bank.reduce.forEach((group, i) => dispatch('reduce', group, Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
          dispatch('gather', bank.gather, w, h);
          if (bank.coarseGather) dispatch('coarseGather', bank.coarseGather, Math.ceil(w / 2), Math.ceil(h / 2));
          if (bank.reconstruct) dispatch('reconstruct', bank.reconstruct, w, h);
          encoder.copyTextureToBuffer({ texture: bank.blurred[kind === 'near' ? 0 : 1] }, { buffer: read, bytesPerRow: w * 8 }, [w, h]);
          device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
          const bytes = Buffer.from(read.getMappedRange().slice(0)); read.unmap(); await save(`${label}-${variant}.bin`, bytes);
          const red = moments(bytes, 0), blue = moments(bytes, 2), expectedCenter = [px / 2 - .25, py / 2 - .25];
          results.push({ label, kind, phase, mixed, smallRadius, variant, red, blue, expectedCenter });
          if (variant === 'coherent') {
            if (smallRadius >= 1) {
              assert.ok(Math.abs(red.mass - 2) < .02, JSON.stringify(red));
              assert.ok(red.center.every((v, i) => Math.abs(v - expectedCenter[i]) < .08), JSON.stringify(red));
            } else assert.ok(red.mass > 0, 'Positive HDR coverage disappeared when radius was packed');
            if (smallRadius === 2) assert.ok(red.second < 1, 'Small source inherited large neighbor footprint');
            if (smallRadius >= 2) assert.ok(red.second >= smallRadius ** 2 / 8 - .3 && red.second < smallRadius ** 2 / 8 + 2.5, 'Footprint variance outside discrete reconstruction budget');
            if (mixed) assert.ok(blue.second > 60 && blue.second < 80);
          }
        }
      }
      for (const kind of ['near', 'far']) for (let phase = 0; phase < phaseCount; phase++) for (const smallRadius of smallRadii) {
        const find = (variant, mixed) => results.find(r => r.kind === kind && r.phase === phase && r.variant === variant && r.mixed === mixed && r.smallRadius === smallRadius);
        assert.deepEqual(find('coherent', true).red, find('coherent', false).red, 'Neighbor depth changed red footprint');
        if (smallRadius >= 1) assert.ok(find('old', true).red.second > 60, 'Control did not reproduce radius inheritance');
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      const continuity = [];
      if (suite === 'extended') for (const kind of ['near', 'far']) for (let phase = 0; phase < phaseCount; phase++) {
        const entries = [5.99, 6.01].map(r => results.find(v => v.kind === kind && v.phase === phase && v.smallRadius === r && v.mixed && v.variant === 'coherent'));
        const bytes = await Promise.all(entries.map(v => readFile(join(output, v.label + '-coherent.bin'))));
        let l1 = 0;
        for (let p = 0; p < w * h; p++) l1 += Math.abs(decodeHalf(bytes[0].readUInt16LE(p * 8)) - decodeHalf(bytes[1].readUInt16LE(p * 8)));
        const normalizedL1 = l1 / 2; assert.ok(normalizedL1 < .02, 'Split transition popped at radius6');
        continuity.push({ kind, phase, normalizedL1 });
      }
      return { passed: true, variant, suite, phaseCount, smallRadii, continuity, results, sourceHashes: sources, errors, cleanupErrors: [], pins,
        ordinaryAccepted: false, performanceAccepted: false,
        scope: 'Actual prefilter, mip reduction and gather; no composite/history/game or timing acceptance' };
    } finally { closing = true; owned.reverse().forEach(r => r.destroy()); device.destroy(); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ passed: report.passed, controls: report.results.length, errors: report.errors }));
}
main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
