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
import { buildSkyQueryCompactionCandidate } from './sky-query-compaction-candidate.mjs';
import { buildSkyQueryFirstFusedCandidate } from './sky-query-first-fused-candidate.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = b => createHash('sha256').update(b).digest('hex');

export function skyQueryDawnOptions(backendLabels = false) {
  check(typeof backendLabels === 'boolean', 'Boolean backend-label policy required');
  return [...dawnCreateOptions('d3d12'), ...(backendLabels
    ? ['enable-dawn-features=use_user_defined_labels_in_backend'] : [])];
}

export function beginSkyQueryPass(encoder, descriptor, marker = null) {
  if (marker === null) return encoder.beginComputePass(descriptor);
  check(typeof marker === 'string' && marker.startsWith('AirSkyQA/'), 'Diagnostic pass marker required');
  encoder.pushDebugGroup(marker);
  let pass;
  try { pass = encoder.beginComputePass(descriptor); }
  catch (error) { encoder.popDebugGroup(); throw error; }
  // Descriptor labels name objects; explicit groups provide profiler time ranges.
  return {
    setPipeline: (...args) => pass.setPipeline(...args),
    setBindGroup: (...args) => pass.setBindGroup(...args),
    dispatchWorkgroups: (...args) => pass.dispatchWorkgroups(...args),
    dispatchWorkgroupsIndirect: (...args) => pass.dispatchWorkgroupsIndirect(...args),
    end() { try { pass.end(); } finally { encoder.popDebugGroup(); } },
  };
}

export function skyQueryQaModes() {
  const plain = { first: 'first', root: 'root', volume: 'volume', color: 'color' };
  const coherent = { ...plain, first: 'coherentFirst', volume: 'coherentVolume', color: 'coherentColor' };
  const shared = { ...coherent, first: 'sharedFirst', color: 'sharedColor' };
  const compact = { ...plain, compact: true, first: 'compactFirst', volume: 'compactVolume', color: 'compactColor',
    firstFinalize: 'compactFinalize', volumeFinalize: 'compactFinalize' };
  return {
    reference: { reference: true, color: 'reference' },
    candidate: plain, omitFirstRoot: { ...plain, root: 'omitFirstRoot' }, badVolume: { ...plain, volume: 'badVolume' },
    coherent, coherentOmit: { ...coherent, root: 'omitFirstRoot' }, coherentBadVolume: { ...coherent, volume: 'coherentBadVolume' },
    sharedSun: shared, sharedOmit: { ...shared, root: 'omitFirstRoot' }, sharedBadVolume: { ...shared, volume: 'coherentBadVolume' },
    compact, compactOmit: { ...compact, root: 'omitFirstRoot' }, compactBadVolume: { ...compact, volume: 'compactBadVolume' },
    compactNoFinalize: { ...compact, firstFinalize: 'compactNoFinalize' }, compactOverflow: { ...compact, first: 'compactOverflow' },
  };
}

export function skyQueryFirstFusedModes() {
  const firstFused = { firstFused: 'fusedFirst', root: 'root', volume: 'volume', color: 'color' };
  return { reference: { reference: true, color: 'reference' }, candidate: skyQueryQaModes().candidate,
    firstFused, firstFusedOmit: { ...firstFused, firstFused: 'fusedFirstOmit' },
    firstFusedBadVolume: { ...firstFused, volume: 'badVolume' } };
}

export async function main(args) {
  const flags = args.slice(5);
  check(args.length >= 5 && args.length <= 7 && new Set(flags).size === flags.length
    && flags.every(flag => ['--backend-labels', '--first-fused'].includes(flag)),
    'Usage: PUBLISHED ORIGINAL SOLAR_INPUT ABSOLUTE_DAWN_MODULE EXISTING_ARTIFACT_DIR [--backend-labels] [--first-fused]');
  const backendLabels = flags.includes('--backend-labels'), firstFused = flags.includes('--first-fused');
  const [publishedPath, originalPath, rayPath, modulePath, output] = args;
  parseArgs([publishedPath, 'd3d12', 'bodyQuery', modulePath]);
  check(isAbsolute(output) && (await stat(output)).isDirectory(), 'Existing output directory required');
  const { published, parsed, selector } = await loadSkyQueryFixture(publishedPath, originalPath, rayPath,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const s = published.stage;
  const coherentStages = buildSkyQueryLayoutCandidate(s.code, selector, s.bindGroups, 'coherent');
  const sharedStages = buildSkyQueryLayoutCandidate(s.code, selector, s.bindGroups, 'shared-sun');
  const compactStages = buildSkyQueryCompactionCandidate(s.code, selector, s.bindGroups);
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
    compactFirst: compactStages.first,
    compactVolume: compactStages.volume,
    compactColor: compactStages.color,
    compactFinalize: compactStages.finalize,
  };
  stages.omitFirstRoot = { ...stages.root, code: stages.root.code.replace('let query = bodyQueries[gid.x];',
    'if (bodyQueryAdmission.tag == 7u) { return; }\n  let query = bodyQueries[gid.x];') };
  stages.badVolume = { ...stages.volume, code: stages.volume.code.replaceAll('= bodyQueryAdmission.tag;', '= bodyQueryAdmission.tag + 1u;') };
  stages.coherentBadVolume = { ...stages.coherentVolume, code: stages.coherentVolume.code.replaceAll('= bodyQueryAdmission.tag;', '= bodyQueryAdmission.tag + 1u;') };
  stages.compactBadVolume = { ...stages.compactVolume, code: stages.compactVolume.code.replaceAll('= bodyQueryAdmission.tag;', '= bodyQueryAdmission.tag + 1u;') };
  stages.compactNoFinalize = { ...stages.compactFinalize, code: stages.compactFinalize.code.replace('  var count =', '  if (bodyQueryAdmission.tag != 0u) { return; }\n  var count =') };
  stages.compactOverflow = { ...stages.compactFirst, code: stages.compactFirst.code.replace('  bodyQueryRecordMap[recordIndex] = slot + 1u;',
    '  atomicStore(&bodyQueryCounter.overflow, 1u);\n  bodyQueryRecordMap[recordIndex] = slot + 1u;') };
  if (firstFused) {
    stages.fusedFirst = buildSkyQueryFirstFusedCandidate(s.code, selector, s.bindGroups);
    const body = selector.functionRange(stages.fusedFirst.code, stages.fusedFirst.entryPoint).text;
    const control = body.replace(/^(fn [^{]+\{)\n/, '$1\n  if (bodyQueryAdmission.tag != 0u) { return; }\n');
    check(control !== body, 'Fused omission must change the entry source');
    stages.fusedFirstOmit = { ...stages.fusedFirst, code: stages.fusedFirst.code.replace(body, control) };
    for (const name of Object.keys(stages)) {
      if (!['first', 'root', 'volume', 'color', 'reference', 'badVolume', 'fusedFirst', 'fusedFirstOmit'].includes(name)) delete stages[name];
    }
  }
  check((firstFused || stages.omitFirstRoot.code !== stages.root.code)
    && stages.badVolume.code !== stages.volume.code, 'Controls must change source');
  const phase = (event, details = {}) => console.log(JSON.stringify({ event, ...details }));
  phase('fixture', { input: parsed.summary, code: Object.fromEntries(Object.entries(stages).map(([name, v]) => [name, { bytes: Buffer.byteLength(v.code), sha256: sha(v.code) }])) });
  if (firstFused) await writeFile(join(output, 'stages.json'), JSON.stringify(Object.fromEntries(
    Object.entries(stages).map(([name, stage]) => [name, { ...stage, sha256: sha(stage.code) }]))) + '\n', { flag: 'wx' });
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(skyQueryDawnOptions(backendLabels)), async gpu => {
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
        const module = device.createShaderModule({ label: `AirSkyQA/${name}`, code: stage.code });
        const info = await module.getCompilationInfo(); check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
        const t = performance.now();
        const pipeline = await device.createComputePipelineAsync({ label: `AirSkyQA/${name}`, layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint: stage.entryPoint } });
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
      const configurations = firstFused ? skyQueryFirstFusedModes() : skyQueryQaModes();
      const run = async (mode, { retain = true, label = mode } = {}) => {
        phase('dispatch-start', { mode, label });
        const config = configurations[mode];
        check(config, 'Known QA graph mode required');
        const compact = config.compact === true;
        const first = createBodyQueryBatch({ device, identity, queryCount: records * 2, generationTag: 7, viewport: [target.width, target.height],
          ...(compact ? { compaction: { records, initialCount: 1 } } : {}) });
        batches.push(first);
        const volume = createBodyQueryBatch({ device, identity, queryCount: records * 12, generationTag: 9, viewport: [target.width, target.height],
          ...(compact ? { compaction: { records, initialCount: 0 } } : {}) });
        batches.push(volume);
        const colors = buffer(records * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, new Uint32Array(records * 4).fill(0x7fc0a111));
        const dependencies = new Map([['group1:0', first.results], ['group1:1', first.ready], ['group1:2', first.admission], ['group1:3', volume.results]]);
        if (compact) { dependencies.set('group1:4', first.map); dependencies.set('group1:5', volume.map); }
        const encoder = device.createCommandEncoder({ label: `AirSkyQA/${label}` });
        encoder.pushDebugGroup(`AirSkyQA/${label}`);
        const querySet = timestamps ? device.createQuerySet({ type: 'timestamp', count: config.reference ? 2 : compact ? 14 : config.firstFused ? 8 : 10 }) : null;
        if (querySet) owned.push(querySet);
        let passCount = 0;
        const passNames = config.reference ? ['reference-color'] : compact
          ? ['first-gather', 'first-finalize', 'first-root', 'volume-gather', 'volume-finalize', 'volume-root', 'color']
          : config.firstFused ? ['first-fused', 'volume-gather', 'volume-root', 'color']
          : ['first-gather', 'first-root', 'volume-gather', 'volume-root', 'color'];
        const ordered = { beginComputePass(d = {}) {
          const index = passCount++, begin = index * 2;
          const passLabel = `AirSkyQA/${label}/${passNames[index]}`;
          return beginSkyQueryPass(encoder, { ...d, label: passLabel,
            ...(querySet ? { timestampWrites: { querySet, beginningOfPassWriteIndex: begin, endOfPassWriteIndex: begin + 1 } } : {}) },
          backendLabels ? passLabel : null);
        } };
        const options = name => ({ pipeline: pipelines[name].pipeline, sceneBindGroups: bindGroups(name, dependencies),
          device, identity, dynamicOffsets: [[], [], stages[name].bindGroups[2].entries.some(e => e.buffer?.hasDynamicOffset) ? [0] : []] });
        if (!config.reference) {
          if (config.firstFused) {
            // QA-only direct pass: no generic batch completion certificate is forged.
            // The same encoder finishes these writes before the volume producer.
            const opts = options(config.firstFused), pass = ordered.beginComputePass();
            pass.setPipeline(opts.pipeline);
            opts.sceneBindGroups.forEach((g, i) => pass.setBindGroup(i, g, opts.dynamicOffsets[i]));
            pass.setBindGroup(3, device.createBindGroup({ layout: opts.pipeline.getBindGroupLayout(3), entries: [
              { binding: 1, resource: { buffer: first.results } }, { binding: 2, resource: { buffer: first.ready } },
              { binding: 3, resource: { buffer: first.admission } },
            ] }));
            pass.dispatchWorkgroups(Math.ceil(records / 64)); pass.end();
          } else {
            first.encodeProducer(ordered, { ...options(config.first), producerCount: records });
            if (compact) first.encodeFinalize(ordered, options(config.firstFinalize));
            first.encode(ordered, options(config.root));
          }
          volume.encodeProducer(ordered, { ...options(config.volume), producerCount: records, dependencies: config.firstFused ? [] : [first] });
          if (compact) volume.encodeFinalize(ordered, options(config.volumeFinalize));
          volume.encode(ordered, options('root'));
        }
        const name = config.color, p = pipelines[name].pipeline;
        if (!config.reference) volume.assertEncoded({ device, identity }, ordered);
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
        if (retain && config.firstFused) for (const [suffix, input, size] of [
          ['first-ready', first.ready, first.byteSizes.ready], ['first-roots', first.results, first.byteSizes.results],
        ]) {
          const target = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.copyBufferToBuffer(input, 0, target, 0, size); queryReadbacks.push({ suffix, target });
        }
        if (retain && compact) for (const [prefix, batch] of [['first', first], ['volume', volume]]) {
          for (const field of mode === 'compact' ? ['requests', 'ready', 'results', 'map', 'counter', 'indirect'] : ['counter', 'indirect']) {
            const size = batch.byteSizes[field === 'results' ? 'results' : field];
            const target = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
            encoder.copyBufferToBuffer(batch[field], 0, target, 0, size);
            queryReadbacks.push({ suffix: `${prefix}-${field}`, target });
          }
        }
        let timeRead;
        if (querySet) {
          const resolve = buffer(passCount * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
          timeRead = buffer(passCount * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.resolveQuerySet(querySet, 0, passCount * 2, resolve, 0); encoder.copyBufferToBuffer(resolve, 0, timeRead, 0, passCount * 16);
        }
        encoder.popDebugGroup();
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
      const warmModes = async (referenceBytes, modes) => {
        const warmed = [];
        const orders = modes.flatMap((_, n) => {
          const order = [...modes.slice(n), ...modes.slice(0, n)]; return [order, [...order].reverse()];
        });
        for (let round = 0; round < 20; round++) for (const mode of orders[round % orders.length]) {
          const sample = await run(mode, { retain: false, label: `${mode}-${round}` });
          check(sample.bytes.equals(referenceBytes), 'Repeated color output changed');
          if (round >= 10) warmed.push({ round, mode, gpuPassMs: sample.gpuPassMs,
            totalMs: sample.gpuPassMs?.reduce((sum, ms) => sum + ms, 0) ?? null });
        }
        return warmed;
      };
      const reference = await run('reference'), actual = await run('candidate');
      if (firstFused) {
        const fused = await run('firstFused'), omitted = await run('firstFusedOmit'), bad = await run('firstFusedBadVolume');
        check(fused.bytes.equals(reference.bytes) && actual.bytes.equals(reference.bytes), 'Fused first color numerical gate failed');
        const poison = Buffer.alloc(records * 16); for (let at = 0; at < poison.length; at += 4) poison.writeUInt32LE(0x7fc0a111, at);
        check(omitted.bytes.equals(poison) && bad.bytes.equals(poison), 'Fused first negative-control gate failed');
        const warmed = await warmModes(reference.bytes, ['reference', 'candidate', 'firstFused']);
        result = { records, skyRecords: parsed.skyRecordIndices.length, firstFused: true,
          referenceSha256: sha(reference.bytes), actualSha256: sha(actual.bytes), firstFusedSha256: sha(fused.bytes), warmed,
          warmupRounds: 10, measuredRounds: 10 };
      } else {
      const omitted = await run('omitFirstRoot'), badVolume = await run('badVolume');
      const coherent = await run('coherent'), coherentOmit = await run('coherentOmit'), coherentBad = await run('coherentBadVolume');
      check(coherent.bytes.equals(reference.bytes) && coherentOmit.bytes.equals(omitted.bytes)
        && coherentBad.bytes.equals(badVolume.bytes), 'Coherent layout numerical/control gate failed');
      const shared = await run('sharedSun'), sharedOmit = await run('sharedOmit'), sharedBad = await run('sharedBadVolume');
      check(shared.bytes.equals(reference.bytes) && sharedOmit.bytes.equals(omitted.bytes)
        && sharedBad.bytes.equals(badVolume.bytes), 'Shared Sun numerical/control gate failed');
      const compact = await run('compact');
      check(compact.bytes.equals(reference.bytes), 'Compact color numerical gate failed');
      for (const mode of ['compactOmit', 'compactBadVolume', 'compactNoFinalize', 'compactOverflow']) {
        const control = await run(mode);
        check(control.bytes.equals(omitted.bytes), `Compact control failed: ${mode}`);
      }
      const warmed = await warmModes(reference.bytes, ['reference', 'candidate', 'compact']);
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
        compactSha256: sha(compact.bytes),
        warmupRounds: 10, measuredRounds: 10, warmed,
        gpuPassMs: { reference: reference.gpuPassMs, candidate: actual.gpuPassMs } };
      check(mismatchedWords === 0 && nonfinite === 0 && inactiveErrors === 0 && positiveComponents > live.size
        && poisonControls === records * 4, 'Complete sky color numerical/control gate failed');
      }
    } catch (error) { errors.push(String(error)); }
    finally {
      try { const e = await device.popErrorScope(); if (e) errors.push(e.message); } catch (e) { errors.push(String(e)); }
      let completion; try { completion = device.queue.onSubmittedWorkDone(); await completion; } catch (e) { errors.push(String(e)); completion = Promise.resolve(); }
      for (const b of batches) try { await b.dispose(completion); } catch (e) { errors.push(String(e)); }
      for (const b of owned) b.destroy(); destroying = true; device.destroy(); await loss;
      device.removeEventListener('uncapturederror', uncaptured);
    }
    const report = { ...result, ok: errors.length === 0, errors, compileMs: timings, artifacts, backendLabels,
      adapter: adapter.info.description, timestamps, performanceAccepted: false, fullSceneAccepted: false };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(report)); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
}
