import { readFile, writeFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSkyQueryFixture } from './sky-query-fixture.mjs';
import { requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildReliefStepObserverStage } from './relief-step-observer-stage.mjs';
import { analyzeReliefStepOverlap } from './relief-step-overlap.mjs';
const check = (ok, text) => { if (!ok) throw Error(text); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const poison = size => Buffer.from(new Uint32Array(size / 4).fill(0x7fc0a111).buffer);
export async function main(args) {
  check(args.length === 6, 'Six pinned observer arguments required');
  const [capture, original, rayDump, modulePath, output, queryPath] = args;
  check(isAbsolute(modulePath) && isAbsolute(output) && (await stat(output)).isDirectory(), 'Local module/output required');
  const allQueries = await readFile(queryPath);
  check(sha(allQueries) === '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d', 'Pinned query bytes required');
  const modelBytes = gunzipSync(await readFile(new URL('../docs/evidence/relief-radial-envelope-20261107/report.json.gz', import.meta.url)), { maxOutputLength: 4 * 1024 * 1024 });
  check(sha(modelBytes) === '789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30', 'Pinned field model required');
  const model = JSON.parse(modelBytes), rows = model.segments.rays;
  const queries = Buffer.concat(rows.map(row => allQueries.subarray(row.queryIndex * 32, row.queryIndex * 32 + 32)));
  check(rows.length === 12 && queries.length === 384, 'Twelve exact queries required');
  const { published, selector } = await loadSkyQueryFixture(capture, original, rayDump,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const reference = buildBodyQueryStage(published.stage.code, selector, published.stage.bindGroups);
  const observed = buildReliefStepObserverStage(reference, selector);
  const artifacts = [], errors = [], owned = [];
  const save = async (name, bytes) => { await writeFile(join(output, name), bytes, { flag: 'wx' }); artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) }); };
  await save('queries.bin', queries); await save('stages.json', Buffer.from(JSON.stringify({ reference, observed }) + '\n'));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
    const device = await adapter.requestDevice({ requiredLimits: requiredLimits(observed, adapter.limits) });
    let destroying = false, overlap = null;
    const lost = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(info.message); });
    const uncaptured = e => errors.push(e.error?.message || String(e));
    device.addEventListener('uncapturederror', uncaptured); device.pushErrorScope('validation');
    const buffer = (size, usage, bytes) => { const b = device.createBuffer({ size, usage }); owned.push(b); if (bytes) device.queue.writeBuffer(b, 0, bytes); return b; };
    try {
      const pipelines = {};
      for (const [name, stage] of Object.entries({ reference, observed })) {
        const layouts = stage.bindGroups.map(g => device.createBindGroupLayout(g));
        const shader = device.createShaderModule({ code: stage.code });
        const info = await shader.getCompilationInfo();
        check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
        const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module: shader, entryPoint: stage.entryPoint } });
        const groups = stage.bindGroups.slice(0, 3).map((g, i) => device.createBindGroup({ layout: layouts[i], entries: g.entries.map(e => {
          const bytes = published.buffers.get(`group${i}:${e.binding}`); check(bytes, 'Captured resource required');
          return { binding: e.binding, resource: { buffer: buffer(bytes.length, (e.buffer.type === 'uniform' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST, bytes) } };
        }) })); pipelines[name] = { pipeline, layouts, groups };
      }
      const run = async (name, label, bytes, omitted = false) => {
        const sizes = { roots: 64, ...(name === 'observed' ? { stats: 256, steps: (12 * 2048 + 4) * 16 } : {}) };
        const buffers = Object.fromEntries(Object.entries(sizes).map(([k, size]) => [k, buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, poison(size))]));
        const requests = buffer(bytes.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, bytes);
        const encoder = device.createCommandEncoder(), p = pipelines[name];
        if (!omitted) {
          const pass = encoder.beginComputePass(); pass.setPipeline(p.pipeline); p.groups.forEach((g, i) => pass.setBindGroup(i, g));
          pass.setBindGroup(3, device.createBindGroup({ layout: p.layouts[3], entries: [
            { binding: 0, resource: { buffer: requests } }, { binding: 1, resource: { buffer: buffers.roots } },
            ...(name === 'observed' ? [{ binding: 4, resource: { buffer: buffers.steps } }, { binding: 5, resource: { buffer: buffers.stats } }] : []),
          ] })); pass.dispatchWorkgroups(1); pass.end();
        }
        const readbacks = Object.fromEntries(Object.entries(sizes).map(([k, size]) => [k, buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ)]));
        for (const [k, size] of Object.entries(sizes)) encoder.copyBufferToBuffer(buffers[k], 0, readbacks[k], 0, size);
        device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
        const result = {};
        for (const [k, b] of Object.entries(readbacks)) { await b.mapAsync(GPUMapMode.READ); result[k] = Buffer.from(new Uint8Array(b.getMappedRange())); b.unmap(); await save(`${label}-${k}.bin`, result[k]); }
        return result;
      };
      const ref = await run('reference', 'reference', queries), normal = await run('observed', 'normal', queries);
      check(ref.roots.equals(normal.roots), 'Instrumented root differs');
      rows.forEach((row, i) => check(normal.roots.readFloatLE(i * 4) === row.expectedRoot, 'Captured root differs'));
      check(normal.roots.subarray(48).equals(poison(16)), 'Root tail changed');
      overlap = analyzeReliefStepOverlap(model, normal.stats, normal.steps);
      check(overlap.all.unsafePositiveEvents === 0, 'Positive model interval contains near-surface trace event');
      const changed = Buffer.from(queries); for (let i = 0; i < 12; i++) changed.fill(0, i * 32 + 16, i * 32 + 28);
      await save('changed-queries.bin', changed);
      const negative = await run('observed', 'changed', changed), omitted = await run('observed', 'omitted', queries, true);
      for (let i = 0; i < 12; i++) check(negative.roots.readFloatLE(i * 4) === -1 && negative.stats.readUInt32LE(i * 16 + 8) === 0, 'Direction control failed');
      check(negative.steps.equals(poison(negative.steps.length)) && negative.stats.subarray(192).equals(poison(64))
        && negative.roots.subarray(48).equals(poison(16)), 'Direction control tail/event poison failed');
      for (const bytes of Object.values(omitted)) check(bytes.equals(poison(bytes.length)), 'Omission poison failed');
    } catch (error) { errors.push(String(error)); }
    finally {
      try { const e = await device.popErrorScope(); if (e) errors.push(e.message); await device.queue.onSubmittedWorkDone(); } catch (e) { errors.push(String(e)); }
      owned.forEach(b => b.destroy()); destroying = true; device.destroy(); await lost; device.removeEventListener('uncapturederror', uncaptured);
    }
    const report = { ok: errors.length === 0, errors, overlap, artifacts, timestamps: false, canRejectRay: false, performanceAccepted: false };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ ok: report.ok, errors, overlap: overlap && { all: overlap.all, misses: overlap.misses, hits: overlap.hits } })); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
