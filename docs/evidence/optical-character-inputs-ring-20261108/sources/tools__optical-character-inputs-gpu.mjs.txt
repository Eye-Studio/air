import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';
import { packOpticalMotionFrame } from '../engine/render/optical-motion-frame.mjs';
import { createWebGPUOpticalCharacterInputs } from '../rhi/webgpu-optical-character-inputs.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, data) => {
    const b = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  for (const path of ['rhi/webgpu-optical-character-inputs.mjs', 'tools/optical-character-inputs-gpu.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const code = `@group(0) @binding(0) var<storage,read> geometry:array<u32>;
@group(0) @binding(1) var<uniform> policy:vec4u;
@group(0) @binding(2) var<storage,read_write> result:array<u32>;
@compute @workgroup_size(32)
fn readInputs(@builtin(global_invocation_id) id:vec3u) {
  if(id.x<28u&&id.x<arrayLength(&geometry)){result[id.x]=geometry[id.x];}
  if(id.x<4u){result[28u+id.x]=policy[id.x];}
}`;
  await save('consumer.wgsl', code);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), resources = [], records = [], errors = []; let owner, failure, closing = false;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (size, usage) => { const b = device.createBuffer({ size, usage }); resources.push(b); return b; };
    try {
      device.pushErrorScope('validation');
      const module = device.createShaderModule({ code }); assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'readInputs' } });
      owner = createWebGPUOpticalCharacterInputs({ device }); assert.equal(await owner.prepare(), false); assert.equal(owner.getStatus().bytes, 0);
      await owner.prepare({ enabled: true });
      const packet = createCharacterPreviousGeometry({ indices: new Uint32Array([0, 1, 2]), vertexCount: 3 }), jobs = [], captures = [], identities = [];
      function stage(generation, consume = true) {
        packet.update({ positions: Float32Array.from({ length: 9 }, (_, i) => generation * 16 + i * .25), poseGeneration: generation - 1 });
        const expected = Buffer.concat([Buffer.from(packet.data.slice().buffer), Buffer.from(packOpticalMotionFrame({ currentGeneration: generation,
          previousGeneration: generation - 1, topologyId: packet.topologyId, enabled: generation > 1, staticWorld: true, spheres: true }).buffer)]);
        const encoder = device.createCommandEncoder(), ticket = owner.stage({ encoder, pose: { generation, previousGeneration: generation - 1,
          previousValid: generation > 1, previousGeometry: packet }, staticWorld: true, spheres: true });
        if (!consume) { ticket.discard(); return; }
        const result = buffer(128, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC), readback = buffer(128, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [ticket.previousGeometryBuffer, ticket.guidePolicyBuffer, result]
          .map((b, binding) => ({ binding, resource: { buffer: b } })) });
        const pass = encoder.beginComputePass(); try { pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(1); } finally { pass.end(); }
        encoder.copyBufferToBuffer(result, 0, readback, 0, 128); device.queue.submit([encoder.finish()]); jobs.push(ticket.afterSubmit(encoder));
        identities.push(ticket.previousGeometryBuffer); captures.push({ generation, expected, readback });
      }
      stage(1); stage(2); stage(3);
      assert.equal(owner.getStatus().inFlight, 3); assert.equal(new Set(identities).size, 3);
      assert.throws(() => stage(4), /inflight/);
      packet.data.fill(0); // Source mutation cannot rewrite any queued slot.
      await Promise.all(jobs); jobs.length = 0;
      packet.data.set(Uint32Array.from({ length: 28 }, (_, i) => captures[0].expected.readUInt32LE(i * 4)));
      stage(4); assert.equal(identities[3], identities[0]); await Promise.all(jobs);
      for (const { generation, expected, readback } of captures) {
        await readback.mapAsync(GPUMapMode.READ); let actual;
        try { actual = Buffer.from(new Uint8Array(readback.getMappedRange())); } finally { readback.unmap(); }
        assert.deepEqual(actual, expected); await save(`frame${generation}-expected.bin`, expected); await save(`frame${generation}-actual.bin`, actual);
        records.push({ generation, bytes: actual.length, sha256: sha(actual) });
      }
      stage(5, false); const beforeOff = owner.getStatus(); await owner.prepare({ enabled: false }); const afterOff = owner.getStatus();
      assert.equal(afterOff.bytes, 0); assert.equal(afterOff.slots, 0); await owner.dispose();
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, records, beforeOff, afterOff, afterDispose: owner.getStatus(), errors,
        simultaneousSlots: 3, reusedFirstSlot: true, ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
        scope: 'Actual shader reads of three immutable in-flight geometry/policy slots, prefix reuse and discard-only shutdown. Not a rendered character, ordinary optics or FPS measurement.' };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = []; if (owner) try { await owner.dispose(); } catch (e) { cleanup.push(e); }
      for (const b of resources) try { b.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; device.destroy(); let timer;
      try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Character GPU input destruction deadline')), 2000); })]); }
      finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Character GPU input cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ executionPassed: true, slots: result.simultaneousSlots, frames: result.records.length, errors: result.errors }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(e => { console.error(e); process.exitCode = 1; });
