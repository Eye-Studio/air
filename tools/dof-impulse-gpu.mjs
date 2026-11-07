import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { packDofGatherFrame } from '../engine/render/dof-gather-frame.mjs';
import { measureDofImpulse } from './dof-energy-metrics.mjs';
import { assessDofImpulseResults } from './dof-impulse-acceptance.mjs';

export function buildDofImpulseCases({ radii = [2, 8, 24], mixed = true } = {}) {
  assert.ok(Array.isArray(radii) && radii.length > 0 && radii.every(r => Number.isFinite(r) && r >= .5 && r <= 32));
  assert.equal(new Set(radii).size, radii.length); assert.equal(typeof mixed, 'boolean');
  const width = 64, height = 64, center = [30, 32], neighbor = [38, 32];
  const cases = [];
  for (const kind of ['near', 'far']) for (const radius of radii) cases.push({ name: `${kind}-${radius}`, kind, radius, mixed: false });
  if (mixed) cases.push({ name: 'near-mixed', kind: 'near', radius: 2, mixed: true });
  for (const spec of cases) {
    const planes = Array.from({ length: 3 }, () => new Float32Array(width * height * 4));
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4, plane = spec.kind === 'near' ? 0 : 1;
      planes[plane][index + 3] = 1;
      planes[2][index + plane] = spec.mixed && x >= 34 ? 24 : spec.radius;
      if (x === center[0] && y === center[1]) planes[plane][index] = 8;
      if (spec.mixed && x === neighbor[0] && y === neighbor[1]) planes[plane][index + 2] = 8;
    }
    spec.levels = [planes];
    // Fixture inputs are independent area-average/max mip data, not GPU reduction evidence.
    for (let level = 1; level < 6; level++) {
      const size = width >> level, previousSize = size * 2, previous = spec.levels[level - 1];
      const next = Array.from({ length: 3 }, () => new Float32Array(size * size * 4));
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let p = 0; p < 3; p++) for (let c = 0; c < 4; c++) {
        const values = [];
        for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) values.push(previous[p][((y * 2 + sy) * previousSize + x * 2 + sx) * 4 + c]);
        next[p][(y * size + x) * 4 + c] = p === 2 ? Math.max(...values) : values.reduce((s, v) => s + v, 0) / 4;
      }
      spec.levels.push(next);
    }
  }
  return { width, height, center, neighbor, inputMass: 8, cases };
}

function encodeHalf(value) {
  if (value === 0) return 0;
  const exponent = Math.floor(Math.log2(value));
  if (exponent < -14) return Math.round(value / 2 ** -24);
  return (exponent + 15) * 1024 + Math.round((value / 2 ** exponent - 1) * 1024);
}

async function main([modulePath, output, variant = 'baseline', suite = 'energy']) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  assert.ok(['baseline', 'binned', 'disc', 'area'].includes(variant));
  assert.ok(['energy', 'continuity'].includes(suite));
  const fixture = buildDofImpulseCases(suite === 'continuity' ? { radii: [2.828125, 2.830078125], mixed: false } : undefined), context = { window: {} };
  const file = variant === 'area' ? 'ray-dof-area-gather.js' : variant === 'disc' ? 'ray-dof-disc-gather.js' : variant === 'binned' ? 'ray-dof-binned-gather.js' : 'ray-dof-gather.js';
  const factory = variant === 'area' ? 'createRayDofAreaGatherWGSL' : variant === 'disc' ? 'createRayDofDiscGatherWGSL' : variant === 'binned' ? 'createRayDofBinnedGatherWGSL' : 'createRayDofGatherWGSL';
  if (variant === 'area') vm.runInNewContext(await readFile(new URL('../shaders/webgpu/ray-dof-disc-gather.js', import.meta.url), 'utf8'), context);
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/' + file, import.meta.url), 'utf8'), context);
  const source = context.window.EngineShaderChunks.webgpuRay[factory]();
  await writeFile(join(output, 'gather.wgsl'), source);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const module = device.createShaderModule({ code: source }), messages = (await module.getCompilationInfo()).messages;
      assert.ok(!messages.some(m => m.type === 'error'), JSON.stringify(messages));
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'dofGatherMain' } });
      const frame = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); owned.push(frame);
      const inputs = Array.from({ length: 3 }, () => { const t = device.createTexture({ size: [64, 64], mipLevelCount: 6, format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); owned.push(t); return t; });
      const outputs = Array.from({ length: 2 }, () => { const t = device.createTexture({ size: [64, 64], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }); owned.push(t); return t; });
      const read = device.createBuffer({ size: 64 * 64 * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); owned.push(read);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: frame } }, ...inputs.map((t, i) => ({ binding: i + 1, resource: t.createView() })),
        { binding: 4, resource: sampler }, ...outputs.map((t, i) => ({ binding: i + 5, resource: t.createView() })),
      ] });
      const results = [], means = new Map();
      for (const spec of fixture.cases) {
        for (let level = 0; level < 6; level++) for (let p = 0; p < 3; p++) {
          const size = 64 >> level, values = Uint16Array.from(spec.levels[level][p], encodeHalf);
          device.queue.writeTexture({ texture: inputs[p], mipLevel: level }, values, { bytesPerRow: size * 8 }, [size, size]);
        }
        for (const mode of [1, 2, 3]) {
          const frames = mode === 2 ? 16 : 1, mean = new Float64Array(64 * 64 * 4);
          for (let seed = 0; seed < frames; seed++) {
            const packet = packDofGatherFrame({ size: [64, 64], mode, seed }); device.queue.writeBuffer(frame, 0, packet);
            const poison = new Uint16Array(64 * 64 * 4).fill(0x7e00);
            const target = outputs[spec.kind === 'near' ? 0 : 1];
            device.queue.writeTexture({ texture: target }, poison, { bytesPerRow: 512 }, [64, 64]);
            const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
            pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(8, 8); pass.end();
            encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: 512 }, [64, 64]);
            device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
            const raw = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
            await writeFile(join(output, `${spec.name}-${mode}-${seed}.bin.gz`), gzipSync(raw));
            for (let i = 0; i < mean.length; i++) { const value = decodeHalf(raw.readUInt16LE(i * 2)); assert.ok(Number.isFinite(value) && value >= 0); mean[i] += value / frames; }
          }
          const metrics = measureDofImpulse({ width: 64, height: 64, rgba: mean, channel: 0, center: fixture.center });
          const neighborMetrics = spec.mixed ? measureDofImpulse({ width: 64, height: 64, rgba: mean, channel: 2, center: fixture.neighbor }) : null;
          results.push({ name: spec.name, kind: spec.kind, radius: spec.radius, mode, frames, inputMass: fixture.inputMass, metrics, neighborMetrics });
          if (suite === 'continuity') means.set(`${spec.name}-${mode}`, mean);
        }
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      let continuity = null;
      if (suite === 'continuity') {
        const checks = [];
        for (const kind of ['near', 'far']) for (const mode of [1, 2, 3]) {
          const a = means.get(`${kind}-2.828125-${mode}`), b = means.get(`${kind}-2.830078125-${mode}`);
          let massA = 0, massB = 0;
          for (let p = 0; p < fixture.width * fixture.height; p++) { massA += a[p * 4]; massB += b[p * 4]; }
          assert.ok(massA > 0 && massB > 0);
          let normalizedL1 = 0;
          for (let p = 0; p < fixture.width * fixture.height; p++) normalizedL1 += Math.abs(a[p * 4] / massA - b[p * 4] / massB);
          checks.push({ kind, mode, normalizedL1, maximum: .01, massA, massB,
            passed: normalizedL1 <= .01 && Math.abs(massA / 8 - 1) <= .05 && Math.abs(massB / 8 - 1) <= .05 });
        }
        continuity = { passed: checks.every(c => c.passed), radii: [2.828125, 2.830078125], checks };
      }
      return { executionPassed: true, variant, suite, continuity, scope: 'Actual isolated gather impulse energy and mixed-radius response; supplied CPU mip inputs, not full optical game or FPS', sourceSha256: createHash('sha256').update(source).digest('hex'), adapter: adapter.info.description, results, errors };
    } finally { owned.forEach(r => r.destroy()); closing = true; device.destroy(); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  await writeFile(join(output, 'assessment.json'), JSON.stringify(report.continuity || assessDofImpulseResults({ results: report.results, center: fixture.center }), null, 2));
  console.log(JSON.stringify({ ...report, results: report.results.map(r => ({ name: r.name, mode: r.mode, frames: r.frames, metrics: r.metrics })) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
