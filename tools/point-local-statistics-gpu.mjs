import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRegionalSourceHost } from './helpers/regional-source-root.mjs';
import { appendPointLocalStatistics } from './research/point-local-statistics.mjs';
import { usePointLocalStatistics } from './research/point-local-statistics-source.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';

async function run(dawn, input, destination) {
  const out = resolve(destination); await mkdir(out); const pins = {};
  const save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.isBuffer(value) ? value : ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(JSON.stringify(value, null, 2));
    await writeFile(join(out, name), b, { flag: 'wx' });
    pins[name] = { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') };
  };
  const fb = await readFile(join(input, 'frame.bin')), rb = await readFile(join(input, 'scene-18.bin'));
  const frame = new Float32Array(fb.buffer, fb.byteOffset, fb.length / 4);
  const logical = new Float32Array(rb.buffer, rb.byteOffset, rb.length / 4);
  const stats = appendPointLocalStatistics(logical), d = logical[15], samples = [];
  const east = logical.slice(d + 8, d + 11), north = logical.slice(d + 12, d + 15), up = logical.slice(d + 16, d + 19);
  const unit = v => { const n = Math.hypot(...v); return v.map(x => x / n); };
  const directions = [Array.from(up), Array.from(east), unit(Array.from(up, (v, i) => v + north[i]))];
  for (const x of [-6000, -1000, -100, -2, 0, 2, 100, 1000, 6000])
    for (const y of [-6000, -1000, -100, -2, 0, 2, 100, 1000, 6000])
      for (const z of [-20, 0, 20]) for (const rd of directions) {
        samples.push(...[0, 1, 2].map(i => frame[4 + i] + east[i] * x + north[i] * y + up[i] * z), 0, ...rd, .5);
      }
  const records = new Float32Array(samples), count = records.length / 8;
  await save('frame.bin', frame); await save('logical.bin', logical); await save('gpu.bin', stats.gpuPacket); await save('records.bin', records);
  const host = await loadRegionalSourceHost(); await save('source-root.json', host.provenance);
  const h = await host.loadRayTransport('direct'), ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
  const params = JSON.parse(await readFile(join(input, 'params.json'), 'utf8')); await save('params.json', params);
  assert.equal(params.pointSampleFusion, true);
  const canonical = h.manifest.buildDirectTransportWGSL(ray, { ...params, reliefSourceCapability: 'single-point-v3' }).files['direct-lighting.wgsl'];
  const entry = `
@group(3) @binding(0) var<storage,read> statsInputs: array<vec4f>;
@group(3) @binding(1) var<storage,read_write> statsResults: array<vec4f>;
@compute @workgroup_size(64)
fn pointStatisticsMain(@builtin(global_invocation_id) gid: vec3u) {
  let enabled = globalReliefEnabled();
  if (gid.x == 0u) { statsResults[0] = vec4f(select(0.0, 1.0, enabled)); }
  if (gid.x >= arrayLength(&statsInputs) / 2u) { return; }
  if (!enabled) { statsResults[gid.x + 1u] = vec4f(0.0); return; }
  let p = statsInputs[gid.x * 2u]; let ray = statsInputs[gid.x * 2u + 1u];
  statsResults[gid.x + 1u] = globalReliefTraceSample(p.xyz, ray.xyz, ray.w);
}`;
  const selector = h.window.EngineWgslModuleSelector;
  const sources = { baseline: selector.selectStageModuleSource(canonical + entry, 'pointStatisticsMain'),
    cached: selector.selectStageModuleSource(usePointLocalStatistics(canonical, h.builder.functionRange) + entry, 'pointStatisticsMain') };
  const api = await import(pathToFileURL(resolve(dawn)).href); Object.assign(globalThis, api.globals);
  const outputs = {}, compiles = [], errors = [];
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), resources = []; let closing = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    const lost = device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (data, usage) => {
      const b = device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength,
        usage: usage | (typeof data === 'number' ? 0 : GPUBufferUsage.COPY_DST) }); resources.push(b);
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
    };
    try {
      device.pushErrorScope('validation');
      const uniform = buffer(frame, GPUBufferUsage.UNIFORM), queries = buffer(records, GPUBufferUsage.STORAGE);
      const result = buffer((count + 1) * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
      const readback = buffer((count + 1) * 16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
      for (const kind of ['baseline', 'cached', 'mutated', 'invalid']) {
        const data = kind === 'baseline' ? logical : stats.gpuPacket.slice();
        if (kind === 'mutated') for (let at = stats.tableOffset; at < data.length; at += 6) {
          data[at] -= 100; data[at + 1] += 100; data[at + 2] -= 100; data[at + 3] += 100;
        }
        if (kind === 'invalid') data[stats.headerOffset] = 0;
        const code = sources[kind === 'baseline' ? 'baseline' : 'cached']; await save(kind + '.wgsl', code);
        const start = performance.now(), module = device.createShaderModule({ code });
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
        const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'pointStatisticsMain' } });
        compiles.push({ kind, ms: performance.now() - start });
        const field = buffer(data, GPUBufferUsage.STORAGE);
        const group0 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: uniform } }, { binding: 18, resource: { buffer: field } }] });
        const group3 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(3), entries: [
          { binding: 0, resource: { buffer: queries } }, { binding: 1, resource: { buffer: result } }] });
        const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group0);
        for (const i of [1, 2]) pass.setBindGroup(i, device.createBindGroup({ layout: pipeline.getBindGroupLayout(i), entries: [] }));
        pass.setBindGroup(3, group3); pass.dispatchWorkgroups(Math.ceil(count / 64)); pass.end();
        encoder.copyBufferToBuffer(result, 0, readback, 0, (count + 1) * 16); device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ); outputs[kind] = Buffer.from(readback.getMappedRange().slice(0)); readback.unmap();
        await save(kind + '.bin', outputs[kind]);
      }
      assert.equal(await device.popErrorScope(), null);
    } finally { await device.queue.onSubmittedWorkDone(); resources.reverse().forEach(b => b.destroy()); closing = true; device.destroy(); await lost; }
  });
  assert.deepEqual(errors, []); assert.deepEqual(outputs.cached, outputs.baseline);
  assert.equal(outputs.cached.readFloatLE(0), 1); assert.equal(outputs.invalid.readFloatLE(0), 0);
  let changed = 0; for (let at = 16; at < outputs.cached.length; at += 4) {
    assert.ok(Number.isFinite(outputs.cached.readFloatLE(at)));
    if (outputs.cached.readUInt32LE(at) !== outputs.mutated.readUInt32LE(at)) changed++;
  }
  assert.ok(changed > 0, 'The cache must actually participate');
  await save('report.json', { passed: true, count, changed, errors, compiles, pins,
    scope: 'Actual source-point trace-field/bound samples; not complete roots, frames or cost acceptance' });
  console.log(JSON.stringify({ passed: true, count, changed, compiles }));
}
const [dawn, input, destination, child] = process.argv.slice(2);
if (child === 'child') await run(dawn, input, destination);
else {
  assert.ok(dawn && input && destination); const out = resolve(destination); await mkdir(out); const logs = { stdout: [], stderr: [] };
  const owner = await runOwnedProcess(process.execPath, [fileURLToPath(import.meta.url), resolve(dawn), resolve(input), join(out, 'probe'), 'child'],
    { deadlineMs: 90000, onOutput(stream, data) { logs[stream].push(data); } });
  for (const [name, parts] of Object.entries(logs)) await writeFile(join(out, name + '.log'), Buffer.concat(parts));
  await writeFile(join(out, 'owner.json'), JSON.stringify(owner, null, 2)); console.log(JSON.stringify(owner)); if (!owner.passed) process.exitCode = 1;
}
