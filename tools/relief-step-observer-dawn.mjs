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
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { prepareReliefCoreSourceCover, exportReliefCoreSourceGrid } from './relief-core-source-cover.mjs';
import { buildReliefDomainSkipCandidate } from './relief-domain-skip-candidate.mjs';
import { cleanupReliefCoreGridDevice } from './relief-core-grid-dawn.mjs';
import { analyzeReliefDomainSkipReadback } from './relief-domain-skip-readback.mjs';
import { buildReliefDomainCacheProducer } from './relief-domain-cache-producer.mjs';
import { buildReliefDomainCacheConsumer } from './relief-domain-cache-consumer.mjs';
import { encodeReliefDomainCacheAdmission } from './relief-domain-cache-abi.mjs';
import { analyzeReliefDomainCache, readReliefDomainCacheTiming } from './relief-domain-cache-readback.mjs';
import { buildReliefDomainMaskStages } from './relief-domain-mask-stages.mjs';
import { analyzeReliefDomainMaskCompletion } from './relief-domain-mask-readback.mjs';
const check = (ok, text) => { if (!ok) throw Error(text); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const poison = size => Buffer.from(new Uint32Array(size / 4).fill(0x7fc0a111).buffer);
export async function main(args) {
  const domainMasked = args.at(-1) === '--domain-masked';
  const domainCache = domainMasked || args.at(-1) === '--domain-cache';
  const recoverHits = domainCache || args.at(-1) === '--domain-recovery';
  const domainSkip = recoverHits || args.at(-1) === '--domain-skip';
  if (domainSkip) args = args.slice(0, -1);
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
  let candidate = null, producer = null, maskedFallback = null, gridBytes = null, cacheAdmission = null, slotsPerQuery = 0;
  if (domainSkip) {
    const source = published.buffers.get('group0:18');
    check(sha(source) === '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b', 'Actual admitted source required');
    const snapshot = prepareCapturedHeightHierarchies(Float32Array.from({ length: source.length / 4 }, (_, i) => source.readFloatLE(i * 4)));
    const grid = exportReliefCoreSourceGrid(prepareReliefCoreSourceCover(snapshot));
    gridBytes = Buffer.alloc(grid.values.byteLength); grid.values.forEach((v, i) => gridBytes.writeFloatLE(v, i * 4));
    check(sha(gridBytes) === '7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5', 'Exact shared source grid required');
    if (domainCache) {
      if (domainMasked) {
        const masked = buildReliefDomainMaskStages(reference,selector); candidate = masked.fast; maskedFallback = masked.fallback;
      } else candidate = buildReliefDomainCacheConsumer(reference, selector);
      producer = buildReliefDomainCacheProducer(reference, selector, { pointFrame: snapshot.sources.actor.frame, grid });
      slotsPerQuery = 2 * Math.max(grid.width,grid.height);
      cacheAdmission = encodeReliefDomainCacheAdmission({ frameTag: 1, sourceTag: 1, queryCount: rows.length, slotsPerQuery });
    } else candidate = buildReliefDomainSkipCandidate(reference, selector, { pointFrame: snapshot.sources.actor.frame, grid, recoverHits });
  }
  const artifacts = [], errors = [], cleanupErrors = [], owned = [];
  const save = async (name, bytes) => { await writeFile(join(output, name), bytes, { flag: 'wx' }); artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) }); };
  await save('queries.bin', queries); await save('stages.json', Buffer.from(JSON.stringify({ reference, observed,
    ...(domainSkip ? { candidate } : {}), ...(domainCache ? { producer } : {}), ...(domainMasked ? { maskedFallback } : {}) }) + '\n'));
  if (domainSkip) await save('grid.bin', gridBytes);
  if (domainCache) await save('cache-admission.bin', cacheAdmission);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
    const timestamps = domainCache && adapter.features.has('timestamp-query');
    const device = await adapter.requestDevice({ requiredLimits: requiredLimits(candidate || observed, adapter.limits),
      requiredFeatures: timestamps ? ['timestamp-query'] : [] });
    let destroying = false, overlap = null, skipAnalysis = null, cacheAnalysis = null, completionAnalysis = null;
    const pipelineMs = {}, cacheControls = [], gpuRuns = {};
    let gpuCost = null;
    const lost = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(info.message); });
    const uncaptured = e => errors.push(e.error?.message || String(e));
    device.addEventListener('uncapturederror', uncaptured); device.pushErrorScope('validation');
    const buffer = (size, usage, bytes) => { const b = device.createBuffer({ size, usage }); owned.push(b); if (bytes) device.queue.writeBuffer(b, 0, bytes); return b; };
    try {
      const pipelines = {};
      for (const [name, stage] of Object.entries({ reference, observed, ...(domainSkip ? { candidate } : {}), ...(domainCache ? { producer } : {}),
        ...(domainMasked ? { maskedFallback } : {}) })) {
        const layouts = stage.bindGroups.map(g => device.createBindGroupLayout(g));
        const shader = device.createShaderModule({ code: stage.code });
        const info = await shader.getCompilationInfo();
        check(!info.messages.some(m => m.type === 'error'), name + ': ' + JSON.stringify(info.messages.map(m =>
          ({ type: m.type, line: m.lineNum, column: m.linePos, message: m.message }))));
        const start = performance.now();
        const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module: shader, entryPoint: stage.entryPoint } });
        pipelineMs[name] = performance.now() - start;
        const groups = stage.bindGroups.slice(0, 3).map((g, i) => device.createBindGroup({ layout: layouts[i], entries: g.entries.map(e => {
          const bytes = published.buffers.get(`group${i}:${e.binding}`); check(bytes, 'Captured resource required');
          return { binding: e.binding, resource: { buffer: buffer(bytes.length, (e.buffer.type === 'uniform' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST, bytes) } };
        }) })); pipelines[name] = { pipeline, layouts, groups };
      }
      const run = async (name, label, bytes, omitted = false, tableBytes = gridBytes, cacheControl = {}) => {
        const sizes = { roots: 64, ...(name === 'observed' ? { stats: 256, steps: (12 * 2048 + 4) * 16 } : {}),
          ...(name === 'candidate' ? { skipstats: 256 } : {}) };
        if (name === 'candidate' && recoverHits) sizes.recovery = 256;
        if (name === 'candidate' && domainCache) Object.assign(sizes, { headers: (rows.length + 4) * 64, records: (rows.length * slotsPerQuery + 4) * 32 });
        if (name === 'candidate' && domainMasked) sizes.completion = (rows.length + 4) * 16;
        const buffers = Object.fromEntries(Object.entries(sizes).map(([k, size]) => [k, buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, poison(size))]));
        const requests = buffer(bytes.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, bytes);
        const cells = name === 'candidate' ? buffer(tableBytes.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, tableBytes) : null;
        const admission = name === 'candidate' && domainCache ? buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, cacheAdmission) : null;
        let consumerAdmission = admission;
        if (admission && (cacheControl.frameTag || cacheControl.sourceTag)) {
          const changed = Buffer.from(cacheAdmission);
          if (cacheControl.frameTag) changed.writeUInt32LE(cacheControl.frameTag, 0);
          if (cacheControl.sourceTag) changed.writeUInt32LE(cacheControl.sourceTag, 4);
          consumerAdmission = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, changed);
        }
        let fallbackAdmission = consumerAdmission;
        if (admission && cacheControl.fallbackFrameTag) {
          const changed = Buffer.from(cacheAdmission); changed.writeUInt32LE(cacheControl.fallbackFrameTag,0);
          fallbackAdmission = buffer(16,GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,changed);
        }
        const encoder = device.createCommandEncoder(), p = pipelines[name];
        const hasFallback = name === 'candidate' && domainMasked;
        const queryCount = hasFallback ? 6 : 4;
        const measuredMaskLabels = ['reference','candidate','fallback','cost-a-before','cost-b','cost-a-after'];
        const querySet = timestamps && name !== 'observed' && !cacheControl.omitFast
          && (!domainMasked || measuredMaskLabels.includes(label)) ? device.createQuerySet({ type: 'timestamp', count: queryCount }) : null;
        if (querySet) owned.push(querySet);
        const passOptions = first => querySet ? { timestampWrites: { querySet, beginningOfPassWriteIndex: first, endOfPassWriteIndex: first + 1 } } : {};
        const hasProducer = !omitted && name === 'candidate' && domainCache && !cacheControl.omitProducer;
        if (hasProducer) {
          const source = pipelines.producer, pass = encoder.beginComputePass(passOptions(0)); pass.setPipeline(source.pipeline);
          source.groups.forEach((g, i) => pass.setBindGroup(i, g));
          pass.setBindGroup(3, device.createBindGroup({ layout: source.layouts[3], entries: [
            { binding: 0, resource: { buffer: requests } }, { binding: 6, resource: { buffer: cells } },
            { binding: 9, resource: { buffer: buffers.headers } }, { binding: 10, resource: { buffer: admission } },
            { binding: 11, resource: { buffer: buffers.records } },
          ] })); pass.dispatchWorkgroups(Math.ceil(rows.length * slotsPerQuery / 64)); pass.end();
        }
        if (!omitted && !(hasFallback && cacheControl.omitFast)) {
          const pass = encoder.beginComputePass(passOptions(2)); pass.setPipeline(p.pipeline); p.groups.forEach((g, i) => pass.setBindGroup(i, g));
          pass.setBindGroup(3, device.createBindGroup({ layout: p.layouts[3], entries: [
            { binding: 0, resource: { buffer: requests } }, { binding: 1, resource: { buffer: buffers.roots } },
            ...(name === 'observed' ? [{ binding: 4, resource: { buffer: buffers.steps } }, { binding: 5, resource: { buffer: buffers.stats } }] : []),
            ...(name === 'candidate' ? [{ binding: 6, resource: { buffer: domainCache ? buffers.records : cells } }, { binding: 7, resource: { buffer: buffers.skipstats } }] : []),
            ...(name === 'candidate' && recoverHits && !domainMasked ? [{ binding: 8, resource: { buffer: buffers.recovery } }] : []),
            ...(name === 'candidate' && domainCache ? [{ binding: 9, resource: { buffer: buffers.headers } },
              { binding: 10, resource: { buffer: consumerAdmission } }] : []),
            ...(hasFallback ? [{ binding: 12, resource: { buffer: buffers.completion } }] : []),
          ] })); pass.dispatchWorkgroups(1); pass.end();
        }
        if (!omitted && hasFallback) {
          const fallback = pipelines.maskedFallback, pass = encoder.beginComputePass(passOptions(4)); pass.setPipeline(fallback.pipeline);
          fallback.groups.forEach((g,i)=>pass.setBindGroup(i,g));
          pass.setBindGroup(3,device.createBindGroup({ layout:fallback.layouts[3],entries:[
            { binding:0,resource:{buffer:requests} },{ binding:1,resource:{buffer:buffers.roots} },
            { binding:8,resource:{buffer:buffers.recovery} },{ binding:10,resource:{buffer:fallbackAdmission} },
            { binding:12,resource:{buffer:buffers.completion} },
          ] })); pass.dispatchWorkgroups(1); pass.end();
        }
        const readbacks = Object.fromEntries(Object.entries(sizes).map(([k, size]) => [k, buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ)]));
        for (const [k, size] of Object.entries(sizes)) encoder.copyBufferToBuffer(buffers[k], 0, readbacks[k], 0, size);
        let timingReadback = null;
        if (querySet && !omitted) {
          const resolve = buffer(queryCount*8, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
          timingReadback = buffer(queryCount*8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.resolveQuerySet(querySet,0,queryCount,resolve,0); encoder.copyBufferToBuffer(resolve,0,timingReadback,0,queryCount*8);
        }
        device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
        const result = {};
        for (const [k, b] of Object.entries(readbacks)) { await b.mapAsync(GPUMapMode.READ); result[k] = Buffer.from(new Uint8Array(b.getMappedRange())); b.unmap(); await save(`${label}-${k}.bin`, result[k]); }
        if (timingReadback) {
          await timingReadback.mapAsync(GPUMapMode.READ); const timing = Buffer.from(new Uint8Array(timingReadback.getMappedRange())); timingReadback.unmap();
          await save(label + '-timestamps.bin', timing);
          gpuRuns[label] = readReliefDomainCacheTiming(timing,hasProducer,hasFallback);
        }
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
      if (domainSkip) {
        const actual = await run('candidate', 'candidate', queries);
        const invalidGrid = Buffer.from(gridBytes);
        for (let i = 0; i < invalidGrid.length; i += 32) { invalidGrid.writeFloatLE(40000, i + 16); invalidGrid.writeFloatLE(-40000, i + 20); }
        await save('invalid-grid.bin', invalidGrid);
        const fallback = await run('candidate', 'fallback', queries, false, invalidGrid);
        check(fallback.roots.equals(ref.roots), 'Unresolved domain changed canonical fallback roots');
        const zero = await run('candidate', 'candidate-zero', changed), absent = await run('candidate', 'candidate-omitted', queries, true);
        const rootsOnly = result => Object.fromEntries(['roots','skipstats',...(recoverHits ? ['recovery'] : [])].map(k => [k,result[k]]));
        skipAnalysis = analyzeReliefDomainSkipReadback({ queryIndices: rows.map(row => row.queryIndex), reference: ref.roots,
          canonicalStats: normal.stats, actual: rootsOnly(actual), fallback: rootsOnly(fallback), zero: rootsOnly(zero), omitted: rootsOnly(absent), recoverHits });
        check(skipAnalysis.attempts > 0 && skipAnalysis.skips > 0, 'No live domain skip was executed');
        if (domainCache) {
          cacheAnalysis = analyzeReliefDomainCache({ headers: actual.headers, records: actual.records, queries,
            admission: cacheAdmission, model, stats: normal.stats, steps: normal.steps });
          check(cacheAnalysis.safetyPassed && cacheAnalysis.nonVacuous, 'Cache field coverage/containment failed');
          if (domainMasked) completionAnalysis = analyzeReliefDomainMaskCompletion({ completion:actual.completion,admission:cacheAdmission,
            roots:actual.roots,reference:ref.roots,recovery:actual.recovery,canonicalStats:normal.stats });
          for (const [name, control] of [['stale-frame', { frameTag: 2 }], ['stale-source', { sourceTag: 2 }], ['missing-producer', { omitProducer: true }]]) {
            const result = await run('candidate', name, queries, false, gridBytes, control);
            check(result.roots.equals(ref.roots), 'Cache-control changed canonical roots: ' + name);
            for (let i = 0; i < rows.length; i++) check(result.skipstats.readUInt32LE(i * 16 + 4) === 0
              && result.skipstats.readUInt32LE(i * 16 + 12) === normal.stats.readUInt32LE(i * 16 + 4), 'Stale/missing cache enabled skipping');
            cacheControls.push({ name, canonicalRoots: true, skipped: 0 });
          }
          if (domainMasked) {
            const missing = await run('candidate','missing-fast',queries,false,gridBytes,{omitFast:true});
            check(missing.roots.equals(ref.roots) && missing.completion.equals(poison(missing.completion.length)), 'Missing fast pass did not retain canonical fallback');
            analyzeReliefDomainMaskCompletion({ completion:missing.completion,admission:cacheAdmission,roots:missing.roots,
              reference:ref.roots,recovery:missing.recovery,canonicalStats:normal.stats },{missingFast:true});
            for(let i=0;i<rows.length;i++) check(missing.recovery.readUInt32LE(i*16)===1,'Missing fast pass skipped canonical work');
            cacheControls.push({name:'missing-fast',canonicalRoots:true,recoveryCalls:rows.length});
            const stale = await run('candidate','stale-completion',queries,false,gridBytes,{fallbackFrameTag:2});
            check(stale.roots.equals(ref.roots),'Stale completion changed canonical roots');
            for(let i=0;i<rows.length;i++) check(stale.recovery.readUInt32LE(i*16)===1,'Stale completion skipped canonical work');
            cacheControls.push({name:'stale-completion',canonicalRoots:true,recoveryCalls:rows.length});
          }
          if (timestamps) {
            const a0 = await run('reference','cost-a-before',queries);
            const b = await run('candidate','cost-b',queries);
            const a1 = await run('reference','cost-a-after',queries);
            check(a0.roots.equals(ref.roots) && a1.roots.equals(ref.roots) && b.roots.equals(actual.roots), 'Cost batch changed roots');
            const before = gpuRuns['cost-a-before'].combinedMs, after = gpuRuns['cost-a-after'].combinedMs;
            const candidateMs = gpuRuns['cost-b'].combinedMs, mean = (before+after)/2;
            gpuCost = { beforeMs: before, afterMs: after, candidateMs, ratioToMeanReference: mean > 0 ? candidateMs/mean : null,
              scope: domainMasked ? 'Twelve fixed body queries; producer + fast + masked canonical fallback and all inter-pass gaps; not full frame/CPU prep/upload'
                : 'Twelve fixed body queries; producer + inter-pass gap + consumer/recovery GPU time; not full frame or CPU preparation/upload cost',
              performanceAccepted: false };
          }
        }
      }
    } catch (error) { errors.push(String(error)); }
    finally {
      const cleanup = await cleanupReliefCoreGridDevice({ device, owned, lost, uncaptured, beginDestroy: () => { destroying = true; } });
      errors.push(...cleanup.errors); cleanupErrors.push(...cleanup.cleanupErrors);
    }
    const report = { ok: errors.length === 0 && cleanupErrors.length === 0, errors, cleanupErrors, overlap, domainSkip, domainCache, domainMasked, recoverHits,
      skipAnalysis, pipelineMs, cacheControls, cacheAnalysis, completionAnalysis, gpuRuns, gpuCost,
      artifacts, timestamps, canRejectRay: false, performanceAccepted: false, ordinaryAccepted: false };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ ok: report.ok, errors, overlap: overlap && { all: overlap.all, misses: overlap.misses, hits: overlap.hits } })); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
