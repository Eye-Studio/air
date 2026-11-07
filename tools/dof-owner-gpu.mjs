import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

async function main([modulePath, output, variant = 'binned']) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  assert.ok(['binned', 'disc', 'area', 'split'].includes(variant));
  const split = variant === 'split';
  const { ray } = await loadRayTransport('glass');
  const ownerSource = (await readFile(new URL('../rhi/webgpu-dof-owner.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  const planSource = (await readFile(new URL('../engine/render/dof-view-plan.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  await writeFile(join(output, 'owner.mjs.txt'), ownerSource); await writeFile(join(output, 'view-plan.mjs.txt'), planSource);
  const shaderFactories = { prefilter: split ? ray.createRayDofCoherentPrefilterWGSL : ray.createRayDofLayerPrefilterWGSL,
    reduce: split ? ray.createRayDofCoherentReduceWGSL : ray.createRayDofReduceWGSL,
    gather: split ? ray.createRayDofSplitGatherWGSL : variant === 'area' ? ray.createRayDofAreaGatherWGSL : variant === 'disc' ? ray.createRayDofDiscGatherWGSL : ray.createRayDofBinnedGatherWGSL, composite: ray.createRayDofCompositeWGSL };
  if (split) {
    shaderFactories.coarseGather = ray.createRayDofSplitCoarseGatherWGSL;
    shaderFactories.reconstruct = ray.createRayDofSplitReconstructWGSL;
  }
  const sourceSha256 = {};
  for (const [id, factory] of Object.entries(shaderFactories)) {
    const source = factory(); sourceSha256[id] = createHash('sha256').update(source).digest('hex');
    await writeFile(join(output, id + '.wgsl'), source);
  }
  const evidence = new URL(`../docs/evidence/dof-${split ? 'binned' : variant}-image-20261107/`, import.meta.url);
  const originalColor = await readFile(new URL('input-color.bin', evidence)), originalDepth = await readFile(new URL('input-depth.bin', evidence));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false, owner;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const make = (format, usage) => { const t = device.createTexture({ size: [128, 80], format, usage }); owned.push(t); return t; };
      const depth = make('rgba32float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      const color = make('rgba16float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      const target = make('rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST);
      const read = device.createBuffer({ size: 128 * 80 * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); owned.push(read);
      const readTarget = async encoder => {
        encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: 1024 }, [128, 80]);
        device.queue.submit([encoder.finish()]); owner.afterSubmit();
        await read.mapAsync(GPUMapMode.READ); const bytes = Buffer.from(read.getMappedRange().slice(0)); read.unmap(); return bytes;
      };
      owner = createWebGPUDofOwner({ device, shaderFactories, coherent: split, split });
      assert.equal(await owner.prepare(), false); assert.equal(owner.getStatus().retainedBytes, 0);
      assert.equal(await owner.prepare({ enabled: true }), true);
      const prepared = owner.getStatus(); assert.ok(prepared.stages.every(s => s.state === 'ready' && s.milliseconds >= 0));
      device.queue.writeTexture({ texture: color }, originalColor, { bytesPerRow: 1024 }, [128, 80]);
      device.queue.writeTexture({ texture: depth }, originalDepth, { bytesPerRow: 2048 }, [128, 80]);
      const optics = { apertureDiameter: .4, focusDistance: 2, fovScale: Math.tan(Math.PI / 6) }, modes = [];
      for (const mode of [1, 2, 3]) {
        const encoder = device.createCommandEncoder(); owner.beginFrame();
        assert.equal(owner.encodeView({ enabled: true, key: 'mono', encoder, depth, color, target, inputRect: [0, 0, 128, 80], mode, ...optics }), true);
        const actual = await readTarget(encoder);
        if (split) {
          for (let i = 0; i < actual.length; i += 2) assert.ok(Number.isFinite(decodeHalf(actual.readUInt16LE(i))));
          for (let i = 6; i < actual.length; i += 8) assert.equal(actual.readUInt16LE(i), originalColor.readUInt16LE(i));
        } else assert.deepEqual(actual, await readFile(new URL(`mode${mode}.bin`, evidence)), `Owner mode${mode} differs from separately executed four-stage chain`);
        await writeFile(join(output, `mode${mode}.bin`), actual); modes.push({ mode, exactStandaloneBytes: !split,
          finiteAndAlphaPreserved: true, retainedBytes: owner.getStatus().retainedBytes });
      }
      const z = new Float32Array(128 * 80 * 4), colors = new Uint16Array(128 * 80 * 4);
      for (let y = 0; y < 80; y++) for (let x = 0; x < 128; x++) {
        z[(y * 128 + x) * 4 + 3] = 8;
        colors.set(x < 63 ? [0x4800, 0, 0, 0x3600] : [0, 0, 0x4800, 0x3900], (y * 128 + x) * 4);
      }
      device.queue.writeTexture({ texture: color }, colors, { bytesPerRow: 1024 }, [128, 80]);
      device.queue.writeTexture({ texture: depth }, z, { bytesPerRow: 2048 }, [128, 80]);
      const stereo = [];
      for (const both of [false, true]) {
        device.queue.writeTexture({ texture: target }, new Uint16Array(128 * 80 * 4).fill(0x7e00), { bytesPerRow: 1024 }, [128, 80]);
        const encoder = device.createCommandEncoder(); owner.beginFrame();
        owner.encodeView({ enabled: true, key: 'left', encoder, depth, color, target, inputRect: [0, 0, 63, 80], mode: 3, ...optics });
        if (both) owner.encodeView({ enabled: true, key: 'right', encoder, depth, color, target, inputRect: [63, 0, 65, 80], mode: 3, ...optics });
        const actual = await readTarget(encoder);
        for (let y = 0; y < 80; y++) for (let x = 0; x < 128; x++) for (let c = 0; c < 4; c++) {
          const word = actual.readUInt16LE(((y * 128 + x) * 4 + c) * 2);
          if (!both && x >= 63) { assert.equal(word, 0x7e00); continue; }
          const expected = x < 63 ? [8, 0, 0, .375][c] : [0, 0, 8, .625][c];
          assert.ok(Math.abs(decodeHalf(word) - expected) < .008, `Eye isolation ${both}/${x}/${y}/${c}`);
          if (c === 3) assert.equal(decodeHalf(word), expected);
        }
        const name = both ? 'both-eyes' : 'left-only'; await writeFile(join(output, name + '.bin'), actual);
        stereo.push({ name, exactCoverage: true, noEyeColorMixing: true, inactivePoison: !both, activeViews: owner.getStatus().views });
      }
      owner.beginFrame(); assert.equal(owner.encodeView({ enabled: false }), false);
      device.queue.submit([device.createCommandEncoder().finish()]); owner.afterSubmit();
      assert.equal(owner.getStatus().views, 0); await owner.dispose();
      assert.equal(owner.getStatus().retainedBytes, 0); assert.equal(owner.getStatus().retirementJobs, 0);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { passed: true, variant, scope: 'Actual production DOF owner GPU roundtrip and odd stereo isolation; not ordinary game routing/native export/FPS', sourceSha256,
        ownerSourceSha256: createHash('sha256').update(ownerSource).digest('hex'), planSourceSha256: createHash('sha256').update(planSource).digest('hex'),
        adapter: adapter.info.description, modes, stereo, preparedStages: prepared.stages, offViews: 0, disposedRetainedBytes: 0, errors };
    } finally {
      try { if (owner?.getStatus().frameOpen) owner.discardFrame(); await owner?.dispose(); }
      finally { owned.forEach(r => r.destroy()); closing = true; device.destroy(); }
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
