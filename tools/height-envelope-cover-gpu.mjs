import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {heightEnvelopeCoverWgsl} from '../shaders/webgpu/height-envelope-cover.mjs';
import {heightEnvelopeQueryFixture, checkHeightEnvelopeQuery} from './height-envelope-query-fixture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export function heightEnvelopeCoverProbe(count) {
  assert.ok(Number.isInteger(count) && count > 0 && count <= 65536);
  return heightEnvelopeCoverWgsl + `
struct Case { rect:vec4i,params:vec4u, }
@group(0) @binding(1) var<storage,read> cases:array<Case>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn mainExact(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}let c=cases[gid.x];outputs[gid.x]=heightEnvelopeRect(c.params.x,c.rect,c.params.y);
}
@compute @workgroup_size(64) fn mainCover(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}let c=cases[gid.x];outputs[gid.x]=heightEnvelopeCover(c.params.x,c.rect);
}`;
}
async function run(dawn, capture, out) {
  await mkdir(out);
  const save = (name, value) => writeFile(join(out, name), typeof value === 'string' || ArrayBuffer.isView(value)
    ? value : JSON.stringify(value, null, 2), {flag: 'wx'});
  const field = await readFile(join(capture, 'probe/global-relief.bin'));
  const fixture = heightEnvelopeQueryFixture(field), count = fixture.cases.length, repeats = 16;
  const code = heightEnvelopeCoverProbe(count);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const report = {passed: false, errors: [], repeats, queries: count, fieldSha256: hash(field),
    packetSha256: hash(fixture.packet), resourcesDestroyed: 0,
    scope: 'Conservative texel covers only; no continuous field/ray/RHI/FPS acceptance. Fixed exact-then-cover timing order.'};
  await save('shader.wgsl', code); await save('input.bin', fixture.input); await save('cases.json', fixture.cases);
  const sources = {};
  for (const name of ['shaders/webgpu/height-envelope-cover.mjs', 'shaders/webgpu/height-envelope-query.mjs',
    'engine/world/height-envelope-gpu-packet.mjs', 'tools/height-envelope-query-fixture.mjs', 'tools/height-envelope-cover-gpu.mjs']) {
    sources[name] = (await readFile(new URL('../' + name, import.meta.url))).toString();
  }
  await save('sources.json', sources);
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({powerPreference: 'high-performance'});
    assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    report.adapter = Object.fromEntries(['vendor', 'device', 'description', 'isFallbackAdapter'].map(key => [key, adapter.info[key]]));
    const device = await adapter.requestDevice({requiredFeatures: ['timestamp-query']}), resources = [];
    const own = resource => (resources.push(resource), resource);
    let closing = false, scoped = true;
    const lost = device.lost.then(info => {if (!closing) report.errors.push(info.message);});
    device.addEventListener('uncapturederror', event => report.errors.push(event.error.message));
    device.pushErrorScope('validation');
    try {
      const start = performance.now(), module = device.createShaderModule({code});
      const messages = (await module.getCompilationInfo()).messages.map(m => ({type: m.type, message: m.message}));
      await save('diagnostics.json', messages); assert.ok(!messages.some(m => m.type === 'error'));
      const pipelines = [];
      for (const entryPoint of ['mainExact', 'mainCover']) pipelines.push(await device.createComputePipelineAsync({layout: 'auto', compute: {module, entryPoint}}));
      report.prepareMs = performance.now() - start;
      const upload = bytes => {const buffer = own(device.createBuffer({size: bytes.length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST})); device.queue.writeBuffer(buffer, 0, bytes); return buffer;};
      const packet = upload(fixture.packet), input = upload(fixture.input), size = count * 16;
      const targets = [0, 1].map(() => own(device.createBuffer({size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST})));
      for (const target of targets) device.queue.writeBuffer(target, 0, new Uint32Array(size / 4).fill(0x7fc00000));
      const reads = [0, 1].map(() => own(device.createBuffer({size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST})));
      const queries = own(device.createQuerySet({type: 'timestamp', count: 4}));
      const timing = own(device.createBuffer({size: 32, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC}));
      const timingRead = own(device.createBuffer({size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST}));
      const encoder = device.createCommandEncoder();
      for (let role = 0; role < 2; role++) {
        const group = device.createBindGroup({layout: pipelines[role].getBindGroupLayout(0), entries: [packet, input, targets[role]].map((buffer, binding) => ({binding, resource: {buffer}}))});
        const pass = encoder.beginComputePass({timestampWrites: {querySet: queries, beginningOfPassWriteIndex: role * 2, endOfPassWriteIndex: role * 2 + 1}});
        pass.setPipeline(pipelines[role]); pass.setBindGroup(0, group);
        for (let repeat = 0; repeat < repeats; repeat++) pass.dispatchWorkgroups(Math.ceil(count / 64));
        pass.end();
      }
      for (let role = 0; role < 2; role++) encoder.copyBufferToBuffer(targets[role], 0, reads[role], 0, size);
      encoder.resolveQuerySet(queries, 0, 4, timing, 0); encoder.copyBufferToBuffer(timing, 0, timingRead, 0, 32);
      device.queue.submit([encoder.finish()]);
      const mapped = async buffer => {await buffer.mapAsync(GPUMapMode.READ); try {return Buffer.from(buffer.getMappedRange().slice(0));} finally {buffer.unmap();}};
      const [exact, cover, times] = await Promise.all([...reads.map(mapped), mapped(timingRead)]);
      await save('exact.bin', exact); await save('cover.bin', cover); await save('timestamps.bin', times);
      report.exact = checkHeightEnvelopeQuery(fixture, exact);
      let covered = 0, invalid = 0, maxNodes = 0;
      for (const [index, c] of fixture.cases.entries()) {
        const [lo, hi, kind, visits] = [0, 4, 8, 12].map(offset => cover.readFloatLE(index * 16 + offset));
        assert.ok([lo, hi, kind, visits].every(Number.isFinite) && lo <= hi);
        if (c.invalid) {assert.equal(kind, 0); assert.equal(visits, 0); assert.deepEqual([lo, hi], [c.global.min, c.global.max]); invalid++;}
        else {assert.equal(kind, 2); assert.ok(lo <= c.expected.min && hi >= c.expected.max, c.name + ' cover enclosure'); assert.ok(Number.isInteger(visits) && visits >= 1 && visits <= 8); covered++;}
        maxNodes = Math.max(maxNodes, visits);
      }
      const t = Array.from({length: 4}, (_, i) => times.readBigUInt64LE(i * 8));
      assert.ok(t[0] <= t[1] && t[1] <= t[2] && t[2] <= t[3] && t[3] > t[0]);
      report.cover = {covered, invalid, maxNodes};
      report.timing = {timestampsNs: t.map(String), exactBatchMs: Number(t[1] - t[0]) / 1e6,
        coverBatchMs: Number(t[3] - t[2]) / 1e6, zeroDurationIsUnresolved: true};
      const error = await device.popErrorScope(); scoped = false; assert.equal(error, null); assert.deepEqual(report.errors, []); report.passed = true;
    } finally {
      if (scoped) report.validationError = (await device.popErrorScope())?.message ?? null;
      for (const resource of resources.reverse()) resource.destroy(); report.resourcesDestroyed = resources.length;
      closing = true; device.destroy(); await lost; await save('report.json', report);
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dawn, capture, out, child] = process.argv.slice(2); assert.ok(dawn && capture && out);
  if (child === 'child') await run(resolve(dawn), resolve(capture), resolve(out));
  else {
    await mkdir(resolve(out)); const logs = {stdout: [], stderr: []};
    const owner = await runOwnedProcess(process.execPath, [fileURLToPath(import.meta.url), resolve(dawn), resolve(capture), join(resolve(out), 'probe'), 'child'], {deadlineMs: 120000, onOutput: (key, bytes) => logs[key].push(bytes)});
    for (const [key, bytes] of Object.entries(logs)) await writeFile(join(out, key + '.log'), Buffer.concat(bytes));
    await writeFile(join(out, 'owner.json'), JSON.stringify(owner, null, 2)); console.log(JSON.stringify(owner)); if (!owner.passed) process.exitCode = 1;
  }
}
