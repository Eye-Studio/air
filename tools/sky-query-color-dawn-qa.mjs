// Complete captured sky branch only. Does not activate the ordinary Solar graph.
import { stat, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadSkyQueryFixture } from './sky-query-fixture.mjs';
import { parseArgs, requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildSkyVolumeQueryGather } from '../shaders/webgpu/sky-volume-query-gather.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { createBodyQueryBatch } from '../rhi/webgpu-body-query-batch.mjs';
import { buildSkyQueryLayoutCandidate } from './sky-query-layout-candidate.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = b => createHash('sha256').update(b).digest('hex');

export async function main(args) {
  check(args.length === 5, 'Usage: PUBLISHED ORIGINAL SOLAR_INPUT ABSOLUTE_DAWN_MODULE EXISTING_ARTIFACT_DIR');
  const [publishedPath, originalPath, rayPath, modulePath, output] = args;
  parseArgs([publishedPath, 'd3d12', 'bodyQuery', modulePath]);
  check(isAbsolute(output) && (await stat(output)).isDirectory(), 'Existing output directory required');
  const { published, parsed, selector } = await loadSkyQueryFixture(publishedPath, originalPath, rayPath,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const s = published.stage;
  const coherentStages = buildSkyQueryLayoutCandidate(s.code, selector, s.bindGroups, 'coherent');
  const sharedStages = buildSkyQueryLayoutCandidate(s.code, selector, s.bindGroups, 'shared-sun');
  const stages = {
    first: buildSkyBodyQueryGather(s.code, selector, s.bindGroups),
    root: buildBodyQueryStage(s.code, selector, s.bindGroups, { readiness: true }),
    volume: buildSkyVolumeQueryGather(s.code, selector, s.bindGroups),
    color: buildSkyQueryColorStage(s.code, selector, s.bindGroups),
    reference: buildSkyQueryColorStage(s.code, selector, s.bindGroups, { reference: true }),
    coherentFirst: coherentStages.first,
    coherentVolume: coherentStages.volume,
    coherentColor: coherentStages.color,
    sharedFirst: sharedStages.first,
    sharedColor: sharedStages.color,
  };
  stages.omitFirstRoot = { ...stages.root, code: stages.root.code.replace('let query = bodyQueries[gid.x];',
    'if (bodyQueryAdmission.tag == 7u) { return; }\n  let query = bodyQueries[gid.x];') };
  stages.badVolume = { ...stages.volume, code: stages.volume.code.replaceAll('= bodyQueryAdmission.tag;', '= bodyQueryAdmission.tag + 1u;') };
  stages.coherentBadVolume = { ...stages.coherentVolume, code: stages.coherentVolume.code.replaceAll('= bodyQueryAdmission.tag;', '= bodyQueryAdmission.tag + 1u;') };
  check(stages.omitFirstRoot.code !== stages.root.code && stages.badVolume.code !== stages.volume.code, 'Controls must change source');
  const phase = (event, details = {}) => console.log(JSON.stringify({ event, ...details }));
  phase('fixture', { input: parsed.summary, code: Object.fromEntries(Object.entries(stages).map(([name, v]) => [name, { bytes: Buffer.byteLength(v.code), sha256: sha(v.code) }])) });
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
    const limits = {};
    for (const stage of Object.values(stages)) for (const [key, value] of Object.entries(requiredLimits(stage, adapter.limits))) limits[key] = Math.max(limits[key] || 0, value);
    const timestamps = adapter.features.has('timestamp-query');
    const device = await adapter.requestDevice({ requiredLimits: limits, requiredFeatures: timestamps ? ['timestamp-query'] : [] });
    const owned = [], batches = [], errors = [], timings = {}, pipelines = {}, artifacts = [];
    let destroying = false, result;
    const uncaptured = e => errors.push(e.error?.message || String(e));
    device.addEventListener('uncapturederror', uncaptured);
    const loss = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(`Lost: ${info.message}`); });
    device.pushErrorScope('validation');
    const buffer = (size, usage, bytes) => {
      const b = device.createBuffer({ size, usage }); owned.push(b);
      if (bytes) device.queue.writeBuffer(b, 0, bytes); return b;
    };
    try {
      for (const [name, stage] of Object.entries(stages)) {
        phase('compile-start', { name });
        const layouts = stage.bindGroups.map(d => device.createBindGroupLayout(d));
        const module = device.createShaderModule({ code: stage.code });
        const info = await module.getCompilationInfo(); check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
        const t = performance.now();
        const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint: stage.entryPoint } });
        timings[name] = performance.now() - t; pipelines[name] = { pipeline, layouts };
        phase('compile-ready', { name, milliseconds: timings[name] });
      }
      const common = new Map();
      for (const [id, bytes] of published.buffers) common.set(id, buffer(bytes.length,
        (id === 'group0:0' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST, bytes));
      common.set('group2:0', buffer(parsed.rawRecords.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, parsed.rawRecords));
      const tile = parsed.metadata.tile, records = tile.width * tile.height;
      common.set('group2:1', buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, new Uint32Array([tile.x, tile.y, tile.width, tile.height])));
      const target = published.metadata.output.find(o => o.id === 'group1:9').descriptor;
      const identity = { snapshotKey: {}, viewKey: {}, frameIndex: 217 };
      const bindGroups = (name, dependencies) => stages[name].bindGroups.slice(0, 3).map((g, i) => device.createBindGroup({ layout: pipelines[name].layouts[i],
        entries: g.entries.map(e => ({ binding: e.binding, resource: { buffer: (i === 1 ? dependencies : common).get(`group${i}:${e.binding}`) } })) }));
      const save = async (name, bytes) => { await writeFile(join(output, name), bytes, { flag: 'wx' }); artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) }); };
      const run = async (mode, { retain = true, label = mode } = {}) => {
        phase('dispatch-start', { mode, label });
        const shared = mode.startsWith('shared');
        const coherent = mode.startsWith('coherent') || shared;
        const omitRoot = mode === 'omitFirstRoot' || mode === 'coherentOmit' || mode === 'sharedOmit';
        const badGeneration = mode === 'badVolume' || mode === 'coherentBadVolume' || mode === 'sharedBadVolume';
        const first = createBodyQueryBatch({ device, identity, queryCount: records * 2, generationTag: 7, viewport: [target.width, target.height] });
        batches.push(first);
        const volume = createBodyQueryBatch({ device, identity, queryCount: records * 12, generationTag: 9, viewport: [target.width, target.height] });
        batches.push(volume);
        const colors = buffer(records * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, new Uint32Array(records * 4).fill(0x7fc0a111));
        const dependencies = new Map([['group1:0', first.results], ['group1:1', first.ready], ['group1:2', first.admission], ['group1:3', volume.results]]);
        const encoder = device.createCommandEncoder();
        const querySet = timestamps ? device.createQuerySet({ type: 'timestamp', count: mode === 'reference' ? 2 : 10 }) : null;
        if (querySet) owned.push(querySet);
        let passCount = 0;
        const ordered = { beginComputePass(d = {}) {
          const begin = passCount++ * 2;
          return encoder.beginComputePass({ ...d, ...(querySet ? { timestampWrites: { querySet, beginningOfPassWriteIndex: begin, endOfPassWriteIndex: begin + 1 } } : {}) });
        } };
        const options = name => ({ pipeline: pipelines[name].pipeline, sceneBindGroups: bindGroups(name, dependencies),
          device, identity, dynamicOffsets: [[], [], stages[name].bindGroups[2].entries.some(e => e.buffer?.hasDynamicOffset) ? [0] : []] });
        if (mode !== 'reference') {
          first.encodeProducer(ordered, { ...options(shared ? 'sharedFirst' : coherent ? 'coherentFirst' : 'first'), producerCount: records });
          first.encode(ordered, options(omitRoot ? 'omitFirstRoot' : 'root'));
          volume.encodeProducer(ordered, { ...options(coherent
            ? badGeneration ? 'coherentBadVolume' : 'coherentVolume'
            : badGeneration ? 'badVolume' : 'volume'), producerCount: records, dependencies: [first] });
          volume.encode(ordered, options('root'));
        }
        const name = mode === 'reference' ? 'reference' : shared ? 'sharedColor' : coherent ? 'coherentColor' : 'color', p = pipelines[name].pipeline;
        if (mode !== 'reference') volume.assertEncoded({ device, identity }, ordered);
        const pass = ordered.beginComputePass(); pass.setPipeline(p);
        bindGroups(name, dependencies).forEach((g, i) => pass.setBindGroup(i, g, i === 2 ? [0] : []));
        pass.setBindGroup(3, device.createBindGroup({ layout: p.getBindGroupLayout(3), entries: [
          { binding: 3, resource: { buffer: volume.admission } }, { binding: 4, resource: { buffer: colors } },
        ] }));
        pass.dispatchWorkgroups(Math.ceil(records / 64)); pass.end();
        const readback = buffer(records * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        encoder.copyBufferToBuffer(colors, 0, readback, 0, records * 16);
        const queryReadbacks = [];
        if (retain && ['candidate', 'coherent', 'sharedSun'].includes(mode)) for (const [suffix, input, size] of [
          ['first-requests', first.requests, first.byteSizes.requests],
          ['first-ready', first.ready, first.byteSizes.ready], ['first-roots', first.results, first.byteSizes.results],
        ]) {
          const target = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.copyBufferToBuffer(input, 0, target, 0, size); queryReadbacks.push({ suffix, target });
        }
        let timeRead;
        if (querySet) {
          const resolve = buffer(passCount * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
          timeRead = buffer(passCount * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.resolveQuerySet(querySet, 0, passCount * 2, resolve, 0); encoder.copyBufferToBuffer(resolve, 0, timeRead, 0, passCount * 16);
        }
        device.queue.submit([encoder.finish()]); const completion = device.queue.onSubmittedWorkDone(); await completion;
        await readback.mapAsync(GPUMapMode.READ); const bytes = Buffer.from(new Uint8Array(readback.getMappedRange())); readback.unmap();
        for (const { suffix, target } of queryReadbacks) {
          await target.mapAsync(GPUMapMode.READ); const raw = Buffer.from(new Uint8Array(target.getMappedRange())); target.unmap();
          await save(`${label}-${suffix}.bin`, raw);
        }
        let gpuPassMs = null;
        if (timeRead) { await timeRead.mapAsync(GPUMapMode.READ); const times = Buffer.from(new Uint8Array(timeRead.getMappedRange())); timeRead.unmap();
          gpuPassMs = Array.from({ length: passCount }, (_, i) => Number(times.readBigUInt64LE(i * 16 + 8) - times.readBigUInt64LE(i * 16)) / 1e6); }
        await Promise.all([first.dispose(completion), volume.dispose(completion)]);
        if (retain) await save(`${label}-colors.bin`, bytes);
        phase('dispatch-complete', { mode, label, gpuPassMs });
        return { bytes, gpuPassMs };
      };
      const reference = await run('reference'), actual = await run('candidate');
      const omitted = await run('omitFirstRoot'), badVolume = await run('badVolume');
      const coherent = await run('coherent'), coherentOmit = await run('coherentOmit'), coherentBad = await run('coherentBadVolume');
      check(coherent.bytes.equals(reference.bytes) && coherentOmit.bytes.equals(omitted.bytes)
        && coherentBad.bytes.equals(badVolume.bytes), 'Coherent layout numerical/control gate failed');
      const shared = await run('sharedSun'), sharedOmit = await run('sharedOmit'), sharedBad = await run('sharedBadVolume');
      check(shared.bytes.equals(reference.bytes) && sharedOmit.bytes.equals(omitted.bytes)
        && sharedBad.bytes.equals(badVolume.bytes), 'Shared Sun numerical/control gate failed');
      const warmed = [];
      const modes = ['reference', 'candidate', 'coherent', 'sharedSun'];
      const orders = modes.flatMap((_, n) => {
        const order = [...modes.slice(n), ...modes.slice(0, n)]; return [order, [...order].reverse()];
      });
      for (let round = 0; round < 20; round++) {
        for (const mode of orders[round % orders.length]) {
          const sample = await run(mode, { retain: false, label: `${mode}-${round}` });
          check(sample.bytes.equals(reference.bytes), 'Repeated color output changed');
          if (round >= 10) warmed.push({ round, mode, gpuPassMs: sample.gpuPassMs,
            totalMs: sample.gpuPassMs?.reduce((sum, ms) => sum + ms, 0) ?? null });
        }
      }
      const live = new Set(parsed.skyRecordIndices); let mismatchedWords = 0, nonfinite = 0, inactiveErrors = 0, poisonControls = 0, positiveComponents = 0;
      for (let i = 0; i < records * 4; i++) {
        if (reference.bytes.readUInt32LE(i * 4) !== actual.bytes.readUInt32LE(i * 4)) mismatchedWords++;
        if (live.has(Math.floor(i / 4))) { if (!Number.isFinite(actual.bytes.readFloatLE(i * 4))) nonfinite++; else if (actual.bytes.readFloatLE(i * 4) > 0) positiveComponents++; }
        else if (actual.bytes.readUInt32LE(i * 4) !== 0x7fc0a111) inactiveErrors++;
        if (omitted.bytes.readUInt32LE(i * 4) === 0x7fc0a111 && badVolume.bytes.readUInt32LE(i * 4) === 0x7fc0a111) poisonControls++;
      }
      result = { records, skyRecords: live.size, mismatchedWords, nonfinite, inactiveErrors, poisonControls, positiveComponents,
        referenceSha256: sha(reference.bytes), actualSha256: sha(actual.bytes), coherentSha256: sha(coherent.bytes),
        sharedSunSha256: sha(shared.bytes),
        warmupRounds: 10, measuredRounds: 10, warmed,
        gpuPassMs: { reference: reference.gpuPassMs, candidate: actual.gpuPassMs } };
      check(mismatchedWords === 0 && nonfinite === 0 && inactiveErrors === 0 && positiveComponents > live.size
        && poisonControls === records * 4, 'Complete sky color numerical/control gate failed');
    } catch (error) { errors.push(String(error)); }
    finally {
      try { const e = await device.popErrorScope(); if (e) errors.push(e.message); } catch (e) { errors.push(String(e)); }
      let completion; try { completion = device.queue.onSubmittedWorkDone(); await completion; } catch (e) { errors.push(String(e)); completion = Promise.resolve(); }
      for (const b of batches) try { await b.dispose(completion); } catch (e) { errors.push(String(e)); }
      for (const b of owned) b.destroy(); destroying = true; device.destroy(); await loss;
      device.removeEventListener('uncapturederror', uncaptured);
    }
    const report = { ...result, ok: errors.length === 0, errors, compileMs: timings, artifacts,
      adapter: adapter.info.description, timestamps, performanceAccepted: false, fullSceneAccepted: false };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(report)); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
}
