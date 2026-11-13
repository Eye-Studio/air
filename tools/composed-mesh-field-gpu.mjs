import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

export async function run([dawn, inputDirectory, output]) {
  await mkdir(output);
  const [source, uniforms, field, points, roleBytes] = await Promise.all(
    ['field.wgsl', 'source-frame.bin', 'relief-packet.bin', 'field-points.bin', 'field-roles.json'].map(name => readFile(join(inputDirectory, name))));
  assert.equal(uniforms.length, 512); assert.equal(points.length, 192 * 16);
  assert.equal(createHash('sha256').update(field).digest('hex'), '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945');
  const roles = JSON.parse(roleBytes); assert.equal(roles.length, 192);
  for (const [name, bytes] of [['executed.wgsl', source], ['uniforms.bin', uniforms], ['points.bin', points], ['roles.json', roleBytes]])
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), resources = [], errors = [];
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    const timer = setTimeout(() => device.destroy(), 30000);
    try {
      const own = r => (resources.push(r), r), upload = (bytes, usage) => {
        const b = own(device.createBuffer({ size: bytes.length, usage: usage | GPUBufferUsage.COPY_DST })); device.queue.writeBuffer(b, 0, bytes); return b;
      };
      const ub = upload(uniforms, GPUBufferUsage.UNIFORM), fb = upload(field, GPUBufferUsage.STORAGE), ib = upload(points, GPUBufferUsage.STORAGE);
      const ob = upload(Buffer.from(new Uint32Array(195 * 4).fill(0xdeadbeef).buffer), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
      const read = own(device.createBuffer({ size: ob.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      const module = device.createShaderModule({ code: source.toString() });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'qaMeshFieldMain' } });
      const group = (index, entries) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries: entries.map(([binding, buffer]) => ({ binding, resource: { buffer } })) });
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0, group(0, [[0, ub], [18, fb]])); pass.setBindGroup(1, group(1, [[30, ib], [31, ob]]));
      pass.dispatchWorkgroups(3); pass.end(); encoder.copyBufferToBuffer(ob, 0, read, 0, read.size); device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ); const actual = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
      await writeFile(join(output, 'actual.bin'), actual, { flag: 'wx' });
      let maxCpuGpuDifference = 0, maxOnMeshField = 0; const signs = { below: 0, above: 0 };
      for (let i = 0; i < 192; i++) {
        const value = actual.readFloatLE(i * 16), expected = points.readFloatLE(i * 16 + 12);
        assert.ok(Number.isFinite(value)); assert.equal(actual.readFloatLE(i * 16 + 4), expected); assert.equal(actual.readFloatLE(i * 16 + 8), 1);
        maxCpuGpuDifference = Math.max(maxCpuGpuDifference, Math.abs(value - roles[i].expected));
        if (roles[i].offset === 0) maxOnMeshField = Math.max(maxOnMeshField, Math.abs(value));
        else if (roles[i].offset < 0 && value < 0) signs.below++;
        else if (roles[i].offset > 0 && value > 0) signs.above++;
      }
      for (let p = 192 * 16; p < actual.length; p += 4) assert.equal(actual.readUInt32LE(p), 0xdeadbeef);
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
      return { maxCpuGpuDifference, maxOnMeshField, signs, points: 192, fieldBytes: field.length,
        errors, replacementAccepted: false, scope: 'Sampled original GPU v4 field at composed-mesh probes and +/-10cm controls. Not a continuous error bound, first-root equality, scene integration or performance acceptance.' };
    } finally { await device.queue.onSubmittedWorkDone().catch(() => {}); resources.reverse().forEach(r => r.destroy()); device.destroy(); clearTimeout(timer); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' }); return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
