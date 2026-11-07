import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { createWebGPUApertureIntegrationOwner } from '../rhi/webgpu-aperture-integration-owner.mjs';

export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, hash = b => createHash('sha256').update(b).digest('hex');
  const save = async (name, bytes) => {
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: hash(bytes) };
  };
  const prior = new URL('../docs/evidence/aperture-integration-20261107/gpu/', import.meta.url);
  const priorBytes = await readFile(new URL('report.json', prior)), priorReport = JSON.parse(priorBytes);
  const input = async file => {
    const bytes = await readFile(new URL(file, prior)), pin = priorReport.pins[file];
    assert.equal(hash(bytes), pin.sha256); assert.equal(bytes.length, pin.bytes); await save(file, bytes); return bytes;
  };
  await save('prior-report.json', priorBytes);
  const originalBytes = await input('original-alpha-stripes.bin');
  const sampleBytes = await Promise.all(priorReport.inputNames.map(input));
  const expected = { full: await input('full-resolved.bin'), partial: await input('partial-resolved.bin') };
  const { ray } = await loadRayTransport('glass');
  const shaderFactories = { accumulate: ray.createRayApertureAccumulateWGSL, resolve: ray.createRayApertureResolveWGSL };
  for (const [id, factory] of Object.entries(shaderFactories)) await save(id + '.wgsl', Buffer.from(factory()));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), external = [], errors = []; let owner, closing = false, primaryError;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const make = (format, size, usage) => {
        const t = device.createTexture({ format, size, usage }); external.push(t); return t;
      };
      const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const original = make('rgba16float', [20, 12], texUsage);
      device.queue.writeTexture({ texture: original }, originalBytes, { bytesPerRow: 160 }, [20, 12]);
      const samples = sampleBytes.map(bytes => {
        const t = make('rgba16float', [20, 12], texUsage);
        device.queue.writeTexture({ texture: t }, bytes, { bytesPerRow: 160 }, [20, 12]); return t;
      });
      const target = make('rgba16float', [20, 12], GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST);
      const masks = [[1, 1, 1, 1], [1, 0, 0, 1]].map(words => {
        const t = make('r32uint', [2, 2], GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST);
        device.queue.writeTexture({ texture: t }, Uint32Array.from(words), { bytesPerRow: 8 }, [2, 2]); return t;
      });
      const read = device.createBuffer({ size: 256 * 12, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); external.push(read);
      const capture = async (texture, file) => {
        const e = device.createCommandEncoder();
        e.copyTextureToBuffer({ texture }, { buffer: read, bytesPerRow: 256 }, [20, 12]);
        device.queue.submit([e.finish()]); await read.mapAsync(GPUMapMode.READ);
        let bytes;
        try {
          const mapped = Buffer.from(read.getMappedRange());
          bytes = Buffer.concat(Array.from({ length: 12 }, (_, y) => Buffer.from(mapped.subarray(y * 256, y * 256 + 160))));
        } finally { read.unmap(); }
        await save(file, bytes); return bytes;
      };
      owner = createWebGPUApertureIntegrationOwner({ device, shaderFactories, capacity: [16, 16], maxPacketsPerFrame: 32,
        maxSamplesPerTile: 4, maxInFlightFrames: 2, maxRetainedBytes: 65536 });
      assert.equal(await owner.prepare(), false); assert.equal(owner.getStatus().retainedBytes, 0);
      assert.equal(await owner.prepare({ enabled: true }), true);
      const prepared = owner.getStatus(), poison = Buffer.alloc(20 * 12 * 8);
      for (let i = 0; i < poison.length; i += 2) poison.writeUInt16LE(0x7e11, i);
      const tiles = [[0, 0, 8, 8], [8, 0, 5, 8], [0, 8, 8, 1], [8, 8, 5, 1]];
      const cases = [{ name: 'full', mask: 0 }, { name: 'partial', mask: 1 },
        { name: 'tiled-full', mask: 0, tiled: true }, { name: 'tiled-partial', mask: 1, tiled: true },
        { name: 'new-frame-reset', mask: 0, oneSample: true }, { name: 'discard-retry', mask: 0, oneSample: true, discard: true }];
      const records = [];
      for (const [caseIndex, c] of cases.entries()) {
        const generation = caseIndex + 1;
        const begin = encoder => owner.beginFrame({ encoder, generation });
        const plan = (local, key, sampleCount) => ({ enabled: true, key, original, target, demand: masks[c.mask],
          viewRect: [3, 0, 13, 9], inputRect: [3 + local[0], local[1], local[2], local[3]],
          outputRect: [1 + local[0], 2 + local[1], local[2], local[3]], sampleCount });
        let stale;
        if (c.discard) {
          const abandoned = device.createCommandEncoder(); begin(abandoned);
          stale = owner.beginTile(plan([0, 0, 13, 9], 'abandoned', 3));
          owner.accumulate({ tile: stale, sample: samples[0], sampleIndex: 0 }); owner.discardFrame();
        }
        device.queue.writeTexture({ texture: target }, poison, { bytesPerRow: 160 }, [20, 12]);
        const encoder = device.createCommandEncoder(); begin(encoder);
        for (const [i, local] of (c.tiled ? tiles : [[0, 0, 13, 9]]).entries()) {
          const token = owner.beginTile(plan(local, 'tile' + i, c.oneSample ? 1 : 3));
          assert.ok(token);
          if (stale) assert.throws(() => owner.accumulate({ tile: stale, sample: samples[0], sampleIndex: 0 }), /Stale/);
          assert.throws(() => owner.accumulate({ tile: token, sample: samples[0], sampleIndex: 1 }), /order/);
          assert.throws(() => owner.sealFrame(), /incomplete/);
          for (let sampleIndex = 0; sampleIndex < (c.oneSample ? 1 : 3); sampleIndex++)
            owner.accumulate({ tile: token, sample: samples[c.oneSample ? 1 : sampleIndex], sampleIndex });
          owner.resolveTile(token);
        }
        const encoded = owner.getStatus(); assert.equal(owner.sealFrame(), true);
        device.queue.submit([encoder.finish()]); owner.afterSubmit();
        const actual = await capture(target, 'owner-' + c.name + '-resolved.bin');
        if (!c.oneSample) assert.deepEqual(actual, expected[c.mask ? 'partial' : 'full']);
        else {
          const reference = Buffer.from(poison);
          for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) {
            const a = (y * 20 + x + 3) * 8, b = ((y + 2) * 20 + x + 1) * 8;
            sampleBytes[1].copy(reference, b, a, a + 6); originalBytes.copy(reference, b + 6, a + 6, a + 8);
          }
          assert.deepEqual(actual, reference); await save(c.name + '-reference.bin', reference);
        }
        await device.queue.onSubmittedWorkDone(); await new Promise(resolve => setImmediate(resolve));
        assert.equal(owner.getStatus().arenas, 1); assert.equal(owner.getStatus().pendingArenas, 0);
        assert.equal(encoded.encodedPackets, (c.tiled ? 4 : 1) * (c.oneSample ? 2 : 4));
        assert.equal(encoded.encodedGroups, c.oneSample ? 2 : 4);
        records.push({ ...c, generation, encoded, afterCompletion: owner.getStatus(), exactKernelBaseline: !c.oneSample, exactSingleSampleReference: !!c.oneSample });
      }
      assert.deepEqual(await capture(original, 'original-unchanged.bin'), originalBytes);
      for (const [i, t] of samples.entries()) assert.deepEqual(await capture(t, `sample${i}-unchanged.bin`), sampleBytes[i]);
      await owner.dispose(); assert.equal(owner.getStatus().retainedBytes, 0);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, prepared, records, disposed: owner.getStatus(), errors,
        scope: 'Actual integration owner, tiled masks, immutable uniform slots, frame reset and discard. Not full optical rendering/FPS/native runtime.' };
    } catch (error) { primaryError = error; throw error; }
    finally {
      const cleanup = [];
      try { if (owner?.getStatus().frameOpen) owner.discardFrame(); await owner?.dispose(); } catch (error) { cleanup.push(error); }
      for (const r of external) try { r.destroy(); } catch (error) { cleanup.push(error); }
      closing = true;
      try { device.destroy(); } catch (error) { cleanup.push(error); }
      if (cleanup.length) throw new AggregateError(primaryError ? [primaryError, ...cleanup] : cleanup, 'Integration owner cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: result.executionPassed, cases: result.records.length, disposedBytes: result.disposed.retainedBytes }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
