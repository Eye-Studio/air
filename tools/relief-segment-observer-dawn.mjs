import { readFile, writeFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSkyQueryFixture } from './sky-query-fixture.mjs';
import { requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { capturedWorldHeightSupport } from './captured-world-height-support.mjs';
import { buildReliefSegmentObserverStage } from './relief-segment-observer-stage.mjs';
import { createSegmentObserverCases, analyzeSegmentObserverReadback } from './relief-segment-observer-cases.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const poison = size => Buffer.from(new Uint32Array(size / 4).fill(0x7fc0a111).buffer);

export async function main(args) {
  check(args.length === 6, 'PUBLISHED ORIGINAL SOLAR_INPUT ABSOLUTE_DAWN_MODULE OUTPUT PINNED_QUERIES required');
  const [publishedPath, originalPath, rayPath, modulePath, output, queryPath] = args;
  check(isAbsolute(modulePath) && isAbsolute(output) && (await stat(output)).isDirectory(), 'Local module/output required');
  check((await stat(queryPath)).size === 366816 && sha(await readFile(queryPath)) === '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d', 'Pinned selected queries required');
  const cohortBytes = gunzipSync(await readFile(new URL('../docs/evidence/relief-segment-cover-20261106/cohort.json.gz', import.meta.url)),
    { maxOutputLength: 1024 * 1024 });
  check(sha(cohortBytes) === 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 'Pinned numerical cover required');
  const { published, selector } = await loadSkyQueryFixture(publishedPath, originalPath, rayPath,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const stage = buildReliefSegmentObserverStage(published.stage, selector);
  const prepared = createSegmentObserverCases(JSON.parse(cohortBytes));
  const model = capturedWorldHeightSupport(await readFile(originalPath)).model;
  const artifacts = [], errors = [], owned = [];
  const save = async (name, bytes) => {
    await writeFile(join(output, name), bytes, { flag: 'wx' });
    artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) });
  };
  await save('inputs.bin', prepared.bytes);
  await save('cases.json', Buffer.from(JSON.stringify(prepared.cases) + '\n'));
  await save('stage.json', Buffer.from(JSON.stringify(stage) + '\n'));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
    const device = await adapter.requestDevice({ requiredLimits: requiredLimits(stage, adapter.limits) });
    let destroying = false, analysis = null, pipelineMs = null, changedFields = 0;
    const lost = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(`Device lost: ${info.message}`); });
    const uncaptured = event => errors.push(event.error?.message || String(event));
    device.addEventListener('uncapturederror', uncaptured); device.pushErrorScope('validation');
    const buffer = (size, usage, data) => {
      const b = device.createBuffer({ size, usage }); owned.push(b); if (data) device.queue.writeBuffer(b, 0, data); return b;
    };
    try {
      const layouts = stage.bindGroups.map(group => device.createBindGroupLayout(group));
      const shader = device.createShaderModule({ code: stage.code, label: 'ReliefSegmentFieldObserver' });
      const info = await shader.getCompilationInfo(); check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
      const start = performance.now();
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
        compute: { module: shader, entryPoint: stage.entryPoint } });
      pipelineMs = performance.now() - start;
      const scene = stage.bindGroups.slice(0, 3).map((group, i) => device.createBindGroup({ layout: layouts[i],
        entries: group.entries.map(entry => {
          const data = published.buffers.get(`group${i}:${entry.binding}`);
          check(data, 'Captured observer resource required');
          return { binding: entry.binding, resource: { buffer: buffer(data.length,
            (entry.buffer.type === 'uniform' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST, data) } };
        }) }));
      const run = async (input, name, omitted = false) => {
        const size = (prepared.cases.length + 4) * 16;
        const queries = buffer(input.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, input);
        const result = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, poison(size));
        const readback = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const encoder = device.createCommandEncoder();
        if (!omitted) {
          const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
          scene.forEach((group, index) => pass.setBindGroup(index, group));
          pass.setBindGroup(3, device.createBindGroup({ layout: layouts[3], entries: [
            { binding: 0, resource: { buffer: queries } }, { binding: 4, resource: { buffer: result } },
          ] }));
          pass.dispatchWorkgroups(Math.ceil(prepared.cases.length / 64)); pass.end();
        }
        encoder.copyBufferToBuffer(result, 0, readback, 0, size);
        device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
        await readback.mapAsync(GPUMapMode.READ); const data = Buffer.from(new Uint8Array(readback.getMappedRange())); readback.unmap();
        await save(name, data); return data;
      };
      const normal = await run(prepared.bytes, 'normal.bin');
      analysis = analyzeSegmentObserverReadback(prepared.cases, normal, model);
      const changed = Buffer.from(prepared.bytes);
      for (let at = 0; at < changed.length; at += 32) changed.writeFloatLE(changed.readFloatLE(at + 4) + 16, at + 4);
      await save('changed-inputs.bin', changed);
      const changedOutput = await run(changed, 'changed.bin');
      check(changedOutput.subarray(prepared.cases.length * 16).equals(poison(64)), 'Changed-input tail poison failed');
      for (let i = 0; i < prepared.cases.length; i++) {
        for (let lane = 0; lane < 4; lane++) check(Number.isFinite(changedOutput.readFloatLE(i * 16 + lane * 4)), 'Nonfinite changed-input observation');
        if (normal.readUInt32LE(i * 16 + 12) !== changedOutput.readUInt32LE(i * 16 + 12)) changedFields++;
      }
      check(changedFields > 0, 'Changed-input field control failed');
      const omitted = await run(prepared.bytes, 'omitted.bin', true);
      check(omitted.equals(poison(omitted.length)), 'Omission poison control failed');
    } catch (error) { errors.push(String(error)); }
    finally {
      try { const error = await device.popErrorScope(); if (error) errors.push(error.message); } catch (error) { errors.push(String(error)); }
      try { await device.queue.onSubmittedWorkDone(); } catch (error) { errors.push(String(error)); }
      for (const resource of owned) resource.destroy(); destroying = true; device.destroy(); await lost;
      device.removeEventListener('uncapturederror', uncaptured);
    }
    const report = { ok: errors.length === 0, errors, samples: prepared.cases.length, analysis, changedFields, pipelineMs, artifacts,
      adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture, device: adapter.info.device, description: adapter.info.description },
      stageSha256: sha(stage.code), cohortSha256: sha(cohortBytes), canRejectRay: false, performanceAccepted: false, fullSceneAccepted: false };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ ok: report.ok, errors, samples: report.samples, analysis, changedFields })); return report;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(error => { console.error(error); process.exitCode = 1; });
}
