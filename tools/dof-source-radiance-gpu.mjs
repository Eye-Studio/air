import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const WIDTH = 8, HEIGHT = 3, ROW = 256, POISON = 0x7e00;

export async function runDofSourceRadiance([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output), 'Require absolute Dawn index.js and fresh output directory');
  await mkdir(output); // Fail closed rather than overwrite a prior receipt.
  const { ray, manifest, window: scope } = await loadRayTransport('specular');
  const source = manifest.buildRayPassWGSL(ray, 'outputRadiance', {
    maxSpheres: 32, worldGeometry: true, primaryWater: true, cloudTransport: false,
  });
  await writeFile(join(output, 'outputRadiance.wgsl'), source, { flag: 'wx' });
  const masked = scope.EngineWgslModuleSelector.maskStageComments(source);
  const struct = /struct FrameUniforms\s*\{([^}]+)\}/.exec(masked)?.[1];
  assert.ok(struct);
  const fields = [...struct.matchAll(/(\w+)\s*:\s*vec4f\s*,/g)].map(m => m[1]);
  assert.equal(struct.replace(/\w+\s*:\s*vec4f\s*,/g, '').trim(), '');
  assert.deepEqual(fields.slice(0, 2), ['resolutionEyeTime', 'camPosFov']);
  const uniformBytes = fields.length * 16, allocatedUniformBytes = Math.ceil(uniformBytes / 256) * 256;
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
      const module = device.createShaderModule({ code: source });
      const info = await module.getCompilationInfo(); assert.ok(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'outputRadianceMain' } });
      const buffer = (size, usage) => { const r = device.createBuffer({ size, usage }); owned.push(r); return r; };
      const texture = format => { const r = device.createTexture({ size: [WIDTH, HEIGHT], format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }); owned.push(r); return r; };
      const uniform = buffer(allocatedUniformBytes, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const water = buffer(128, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const depth = texture('rgba32float'), flags = texture('rgba16float'), color = texture('rgba16float'), target = texture('rgba16float');
      const reads = [0, 1].map(() => buffer(ROW * HEIGHT, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ));
      const group0 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: uniform } }, { binding: 17, resource: { buffer: water } },
      ] });
      const group1 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [
        [0, depth], [2, flags], [5, color], [6, target],
      ].map(([binding, resource]) => ({ binding, resource: resource.createView() })) });
      const depths = new Float32Array(WIDTH * HEIGHT * 4), tags = new Uint16Array(WIDTH * HEIGHT * 4);
      const rawColor = new Uint16Array(WIDTH * HEIGHT * 4);
      const flagValues = [16, 18, 48, 50, 0, 2, 16, 18];
      // Every flag is exactly representable in half precision; construct bits without a converter.
      const halfFlag = value => value === 0 ? 0 : value === 2 ? 0x4000 : value === 16 ? 0x4c00 :
        value === 18 ? 0x4c80 : value === 48 ? 0x5200 : 0x5240;
      for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
        const p = (y * WIDTH + x) * 4;
        depths[p + 3] = [2, 0, -1][y]; tags[p + 2] = halfFlag(flagValues[x]);
        assert.equal(decodeHalf(tags[p + 2]), flagValues[x]);
        rawColor.set([0x4800, 0x4400, 0x4000, 0x3600], p);
      }
      for (const [resource, data, stride] of [[depth, depths, 16], [flags, tags, 8], [color, rawColor, 8]])
        device.queue.writeTexture({ texture: resource }, data, { bytesPerRow: WIDTH * stride }, [WIDTH, HEIGHT]);
      await writeFile(join(output, 'input-color.bin'), rawColor, { flag: 'wx' });
      await writeFile(join(output, 'input-depth.bin'), depths, { flag: 'wx' });
      await writeFile(join(output, 'input-flags.bin'), tags, { flag: 'wx' });
      const cases = [];
      for (const [name, cameraY, enabled] of [['underwater', -1, true], ['above', 1, true], ['disabled', -1, false]]) {
        const waterWords = new Float32Array(32);
        waterWords[0] = enabled ? 1 : 0; waterWords[1] = 1; waterWords[4] = 100;
        waterWords[12] = waterWords[17] = waterWords[22] = waterWords[28] = 1;
        waterWords.set([0.1, 0.2, 0.3], 24);
        device.queue.writeBuffer(water, 0, waterWords);
        await writeFile(join(output, name + '-water.bin'), waterWords, { flag: 'wx' });
        let previous;
        for (const variant of ['omitted', 'left-only', 'both', 'repeat']) {
          device.queue.writeTexture({ texture: target }, new Uint16Array(WIDTH * HEIGHT * 4).fill(POISON),
            { bytesPerRow: WIDTH * 8 }, [WIDTH, HEIGHT]);
          const encoder = device.createCommandEncoder();
          // Separate immutable uniforms per eye would also work; encoded copies ensure
          // these two dispatches cannot observe the final queue.writeBuffer contents.
          if (variant !== 'omitted') for (const offset of variant === 'left-only' ? [0] : [0, 3]) {
            const packet = new Float32Array(allocatedUniformBytes / 4);
            packet.set([3, HEIGHT, offset, 0]); packet.set([0, cameraY, 0, 60], 4);
            const upload = buffer(allocatedUniformBytes, GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
            device.queue.writeBuffer(upload, 0, packet);
            await writeFile(join(output, `${name}-${variant}-eye${offset}-uniform.bin`), packet, { flag: 'wx' });
            encoder.copyBufferToBuffer(upload, 0, uniform, 0, allocatedUniformBytes);
            const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
            pass.setBindGroup(0, group0); pass.setBindGroup(1, group1); pass.dispatchWorkgroups(1, 1); pass.end();
          }
          [target, color].forEach((texture, i) => encoder.copyTextureToBuffer({ texture }, { buffer: reads[i], bytesPerRow: ROW }, [WIDTH, HEIGHT]));
          device.queue.submit([encoder.finish()]);
          const packets = [];
          for (const read of reads) {
            await read.mapAsync(GPUMapMode.READ);
            try { packets.push(Buffer.from(read.getMappedRange().slice(0))); } finally { read.unmap(); }
          }
          const words = new Uint16Array(packets[0].buffer, packets[0].byteOffset, packets[0].length / 2);
          for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) for (let c = 0; c < 4; c++) {
            const active = variant !== 'omitted' && x < (variant === 'left-only' ? 3 : 6);
            const actualWord = words[y * ROW / 2 + x * 4 + c];
            if (!active) { assert.equal(actualWord, POISON); continue; }
            const attenuated = enabled && cameraY < 0 && y === 0 && (flagValues[x] & 16) !== 0;
            const expected = c === 3 ? 0.375 : [8, 4, 2][c] * (attenuated ? Math.exp(-waterWords[24 + c] * 2) : 1);
            const actual = decodeHalf(actualWord);
            assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= Math.max(2 ** -24, Math.abs(expected) * 0.003),
              `${name}/${variant} ${x},${y},${c}: ${actual} != ${expected}`);
            if (!attenuated || c === 3) assert.equal(actualWord, rawColor[(y * WIDTH + x) * 4 + c]);
          }
          for (let y = 0; y < HEIGHT; y++) assert.deepEqual(packets[1].subarray(y * ROW, y * ROW + WIDTH * 8),
            Buffer.from(rawColor.buffer, y * WIDTH * 8, WIDTH * 8), 'Raw meter/source input changed');
          if (variant === 'repeat') assert.deepEqual(packets[0], previous);
          if (variant === 'both') previous = packets[0];
          const file = `${name}-${variant}.bin`;
          await writeFile(join(output, file), packets[0], { flag: 'wx' });
          cases.push({ name, variant, file, bytes: packets[0].length, sha256: hash(packets[0]), passed: true });
        }
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      result = { passed: true, sourceSha256: hash(source), uniformBytes, allocatedUniformBytes,
        fieldOffsets: Object.fromEntries(fields.map((name, i) => [name, i * 16])),
        adapter: adapter.info.description, cases, errors,
        scope: 'Standalone selected source-radiance attenuation and odd-eye bounds; not layered DOF image/native/FPS acceptance',
        performanceAccepted: false, ordinaryAccepted: false };
    } catch (error) { failure = error; }
    finally {
      for (const resource of owned) { try { resource.destroy(); } catch (error) { cleanupErrors.push(error); } }
      closing = true;
      let destroyed = false;
      try { device.destroy(); destroyed = true; } catch (error) { cleanupErrors.push(error); }
      if (destroyed) {
        let timer;
        try {
          await Promise.race([device.lost, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Device destruction deadline exceeded')), 2000);
          })]);
        } catch (error) { cleanupErrors.push(error); }
        finally { clearTimeout(timer); }
      }
      try { device.removeEventListener('uncapturederror', onError); } catch (error) { cleanupErrors.push(error); }
    }
    if (failure || cleanupErrors.length) throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], 'Source radiance gate failed');
    assert.deepEqual(errors, []); return { ...result, cleanupErrors: [] };
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  runDofSourceRadiance(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
