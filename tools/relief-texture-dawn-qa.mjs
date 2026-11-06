// QA only: exact relief data/frame transports; no ordinary renderer activation.
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadSkyQueryFixture } from './sky-query-fixture.mjs';
import { requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildBodyQueryStage, assembleBodyQueryModule } from '../shaders/webgpu/body-query-stage.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { createBodyQueryBatch } from '../rhi/webgpu-body-query-batch.mjs';
import { buildReliefTextureCandidate, RELIEF_TEXTURE_WIDTH } from './relief-texture-candidate.mjs';
import { buildReliefFrameUniformCandidate, packReliefFrameUniform } from './relief-frame-uniform-candidate.mjs';
import { buildReliefRootContextCandidate } from './relief-root-context-candidate.mjs';
import { buildReliefQueryCounters, analyzeReliefQueryCounters } from './relief-query-counters.mjs';

const check = (value, message) => { if (!value) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const poison = count => Buffer.from(new Uint32Array(count).fill(0x7fc0a111).buffer);

export async function main(args) {
  check(args.length === 6 || (args.length === 7 && ['--frame-uniform', '--root-context', '--query-counters'].includes(args[6])),
    'PUBLISHED ORIGINAL SOLAR_INPUT ABSOLUTE_DAWN_MODULE OUTPUT ROOT_QUERIES [--frame-uniform|--root-context|--query-counters] required');
  const frameUniform = args[6] === '--frame-uniform', rootContext = args[6] === '--root-context';
  const queryCounters = args[6] === '--query-counters';
  const textureTransport = !frameUniform && !rootContext && !queryCounters;
  const candidateRoot = queryCounters ? 'countedRoot' : rootContext ? 'contextRoot' : frameUniform ? 'frameRoot' : 'textureRoot';
  const candidateSky = rootContext ? 'contextReference' : frameUniform ? 'frameReference' : 'textureReference';
  const probeName = frameUniform ? 'frameProbe' : 'textureProbe';
  const [publishedPath, originalPath, rayPath, modulePath, output, queryPath] = args;
  check(isAbsolute(modulePath) && isAbsolute(output) && (await stat(output)).isDirectory(), 'Local module and existing output required');
  check((await stat(queryPath)).size === 366816, 'Pinned bounded query file required');
  const queries = await readFile(queryPath);
  check(sha(queries) === '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d', 'Pinned exact query bytes required');
  const { published, parsed, selector } = await loadSkyQueryFixture(publishedPath, originalPath, rayPath,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const base = published.stage;
  const stages = {
    root: buildBodyQueryStage(base.code, selector, base.bindGroups),
    ...(!queryCounters ? { reference: buildSkyQueryColorStage(base.code, selector, base.bindGroups, { reference: true }) } : {}),
  };
  const transform = stage => queryCounters ? buildReliefQueryCounters(stage, selector) : rootContext ? buildReliefRootContextCandidate(stage, selector)
    : frameUniform ? buildReliefFrameUniformCandidate(stage, selector) : buildReliefTextureCandidate(stage, selector);
  stages[candidateRoot] = transform(stages.root);
  if (!queryCounters) stages[candidateSky] = transform(stages.reference);
  const probe = { code: `@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;
@group(3) @binding(4) var<storage, read_write> probeOutput: array<u32>;
@compute @workgroup_size(64, 1, 1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  let index = gid.x + gid.y * 65536u;
  if (index < arrayLength(&globalRelief)) { probeOutput[index] = bitcast<u32>(globalRelief[index]); }
}`, entryPoint: 'probeMain', bindGroups: [{ entries: [{ binding: 18, visibility: 4, buffer: { type: 'read-only-storage' } }] },
    { entries: [] }, { entries: [] }, { entries: [{ binding: 4, visibility: 4, buffer: { type: 'storage' } }] }] };
  const frameProbe = () => assembleBodyQueryModule(base.code, selector, base.bindGroups, `
@group(3) @binding(4) var<storage, read_write> qaFrameProbeOutput: array<vec4u>;
@compute @workgroup_size(64, 1, 1)
fn qaFrameProbeMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= 8u) { return; }
  let frame = globalReliefPointFrameAt(u32(globalRelief[15]));
  var value = frame.anchor;
  if (gid.x == 1u) { value = frame.east; }
  if (gid.x == 2u) { value = frame.north; }
  if (gid.x == 3u) { value = frame.up; }
  if (gid.x == 4u) { value = frame.grid; }
  if (gid.x == 5u) { value = frame.projection; }
  if (gid.x == 6u) { value = frame.gradient; }
  if (gid.x == 7u) { value = frame.contract; }
  qaFrameProbeOutput[gid.x] = bitcast<vec4u>(value);
}`, 'qaFrameProbeMain', [{ binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 128 } }]);
  if (!rootContext && !queryCounters) stages[probeName] = transform(frameUniform ? frameProbe() : probe);
  await writeFile(join(output, 'stages.json'), JSON.stringify(stages) + '\n', { flag: 'wx' });
  const field = published.buffers.get('group0:18'), count = field.length / 4, width = RELIEF_TEXTURE_WIDTH, height = Math.ceil(count / width);
  const packet = frameUniform ? packReliefFrameUniform(field) : null;
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
    const limits = {};
    for (const stage of Object.values(stages)) for (const [key, value] of Object.entries(requiredLimits(stage, adapter.limits))) limits[key] = Math.max(limits[key] || 0, value);
    if (textureTransport) check(height <= adapter.limits.maxTextureDimension2D, 'Texture dimension cap');
    const timestamps = !queryCounters && adapter.features.has('timestamp-query');
    const device = await adapter.requestDevice({ requiredLimits: limits, requiredFeatures: timestamps ? ['timestamp-query'] : [] });
    const owned = [], batches = [], artifacts = [], errors = [], compileMs = {}, pipelines = {};
    let destroying = false, result;
    const loss = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(`Lost: ${info.message}`); });
    const uncaptured = event => errors.push(event.error?.message || String(event));
    device.addEventListener('uncapturederror', uncaptured); device.pushErrorScope('validation');
    const buffer = (size, usage, bytes) => {
      const b = device.createBuffer({ size, usage }); owned.push(b);
      if (bytes) device.queue.writeBuffer(b, 0, bytes); return b;
    };
    const save = async (name, bytes) => {
      await writeFile(join(output, name), bytes, { flag: 'wx' }); artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) });
    };
    try {
      for (const [name, stage] of Object.entries(stages)) {
        console.log(JSON.stringify({ event: 'compile-start', name }));
        const layouts = stage.bindGroups.map(d => device.createBindGroupLayout(d));
        const module = device.createShaderModule({ code: stage.code, label: `ReliefTextureQA/${name}` });
        const info = await module.getCompilationInfo(); check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
        const start = performance.now();
        const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint: stage.entryPoint } });
        compileMs[name] = performance.now() - start; pipelines[name] = { pipeline, layouts };
      }
      const common = new Map();
      for (const [id, bytes] of published.buffers) common.set(id, buffer(bytes.length,
        (id === 'group0:0' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST, bytes));
      common.set('group2:0', buffer(parsed.rawRecords.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, parsed.rawRecords));
      const tile = parsed.metadata.tile, records = tile.width * tile.height;
      common.set('group2:1', buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, new Uint32Array([tile.x, tile.y, tile.width, tile.height])));
      if (textureTransport || frameUniform) common.set('group0:19', buffer(packet?.length ?? 16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, packet ?? new Uint32Array([count, 0, 0, 0])));
      let view;
      if (textureTransport) {
        check(height <= device.limits.maxTextureDimension2D, 'Device texture dimension cap');
        const texture = device.createTexture({ size: [width, height], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); owned.push(texture);
        const padded = Buffer.alloc(width * height * 4); field.copy(padded);
        device.queue.writeTexture({ texture }, padded, { bytesPerRow: width * 4, rowsPerImage: height }, { width, height });
        view = texture.createView();
      }
      const target = published.metadata.output.find(o => o.id === 'group1:9').descriptor;
      const admission = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        new Uint32Array([records * 12, 9, target.width, target.height]));
      const identity = { snapshotKey: {}, viewKey: {}, frameIndex: 217 };
      const groups = (name, packetOverride) => stages[name].bindGroups.slice(0, 3).map((group, i) => device.createBindGroup({ layout: pipelines[name].layouts[i],
        entries: group.entries.map(entry => ({ binding: entry.binding, resource: entry.texture ? view : {
          buffer: packetOverride && i === 0 && entry.binding === 19 ? packetOverride : common.get(`group${i}:${entry.binding}`),
        } })) }));
      const offsets = name => stages[name].bindGroups.slice(0, 3).map(group => group.entries.some(e => e.buffer?.hasDynamicOffset) ? [0] : []);
      const run = async (name, { retain = false, omitted = false, bytes = queries, packetOverride, suffix } = {}) => {
        const root = name === 'root' || name === candidateRoot, probing = name === probeName;
        const size = root ? bytes.length / 8 : probing ? frameUniform ? 128 : field.length : records * 16;
        const batch = root ? createBodyQueryBatch({ device, identity, queryBytes: bytes }) : null;
        if (batch) batches.push(batch);
        const counted = queryCounters && name === candidateRoot;
        const statsSize = counted ? (bytes.length / 32 + 4) * 16 : 0;
        const stats = counted ? buffer(statsSize, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, poison(statsSize / 4)) : null;
        const statsReadback = counted ? buffer(statsSize, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ) : null;
        const outputBuffer = batch?.results ?? buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, poison(size / 4));
        const readback = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const encoder = device.createCommandEncoder(), querySet = timestamps ? device.createQuerySet({ type: 'timestamp', count: 2 }) : null;
        if (querySet) owned.push(querySet);
        const wrapped = { beginComputePass: descriptor => encoder.beginComputePass({ ...descriptor,
          ...(querySet ? { timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {}) }) };
        const sceneBindGroups = groups(name, packetOverride), dynamicOffsets = offsets(name), p = pipelines[name].pipeline;
        if (!omitted) {
          if (counted) {
            // Diagnostic binding4 is not an ordinary batch dependency contract.
            // Readback is fenced before this unencoded batch owner is disposed.
            const pass = wrapped.beginComputePass({}); pass.setPipeline(p);
            sceneBindGroups.forEach((g, i) => pass.setBindGroup(i, g, dynamicOffsets[i]));
            pass.setBindGroup(3, device.createBindGroup({ layout: p.getBindGroupLayout(3), entries: [
              { binding: 0, resource: { buffer: batch.requests } }, { binding: 1, resource: { buffer: batch.results } },
              { binding: 4, resource: { buffer: stats } },
            ] }));
            pass.dispatchWorkgroups(batch.dispatch.x, 1, 1); pass.end();
          } else if (batch) batch.encode(wrapped, { pipeline: p, sceneBindGroups, dynamicOffsets, device, identity });
          else {
            const pass = wrapped.beginComputePass({}); pass.setPipeline(p);
            sceneBindGroups.forEach((g, i) => pass.setBindGroup(i, g, dynamicOffsets[i]));
            pass.setBindGroup(3, device.createBindGroup({ layout: p.getBindGroupLayout(3), entries: [
              ...(!probing ? [{ binding: 3, resource: { buffer: admission } }] : []), { binding: 4, resource: { buffer: outputBuffer } },
            ] }));
            pass.dispatchWorkgroups(probing ? frameUniform ? 1 : 1024 : Math.ceil(records / 64), probing && !frameUniform ? Math.ceil(count / 65536) : 1, 1); pass.end();
          }
        }
        encoder.copyBufferToBuffer(outputBuffer, 0, readback, 0, size);
        if (counted) encoder.copyBufferToBuffer(stats, 0, statsReadback, 0, statsSize);
        let times;
        if (querySet && !omitted) {
          const resolve = buffer(16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
          times = buffer(16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.resolveQuerySet(querySet, 0, 2, resolve, 0); encoder.copyBufferToBuffer(resolve, 0, times, 0, 16);
        }
        device.queue.submit([encoder.finish()]); const completion = device.queue.onSubmittedWorkDone(); await completion;
        await readback.mapAsync(GPUMapMode.READ); const data = Buffer.from(new Uint8Array(readback.getMappedRange())); readback.unmap();
        let counterBytes;
        if (counted) {
          await statsReadback.mapAsync(GPUMapMode.READ);
          counterBytes = Buffer.from(new Uint8Array(statsReadback.getMappedRange())); statsReadback.unmap();
          if (retain) await save(`${name}${suffix ?? (omitted ? '-omitted' : bytes === queries ? '' : '-changed')}-stats.bin`, counterBytes);
        }
        let gpuMs = null;
        if (times) { await times.mapAsync(GPUMapMode.READ); const raw = Buffer.from(new Uint8Array(times.getMappedRange())); times.unmap(); gpuMs = Number(raw.readBigUInt64LE(8) - raw.readBigUInt64LE(0)) / 1e6; }
        if (batch) await batch.dispose(completion);
        if (retain) await save(`${name}${suffix ?? (omitted ? '-omitted' : bytes === queries ? '' : '-changed')}.bin`, data);
        return { data, gpuMs, counterBytes };
      };
      let roundtrip;
      if (!rootContext && !queryCounters) {
        roundtrip = await run(probeName, { retain: true });
        check(roundtrip.data.equals(packet ? packet.subarray(16) : field), 'Metadata/data word transport differs');
      }
      if (frameUniform) {
        const changedPacket = Buffer.from(packet); changedPacket.writeUInt32LE((changedPacket.readUInt32LE(16) ^ 1) >>> 0, 16);
        const changedUniform = buffer(144, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, changedPacket);
        const consumed = await run(probeName, { retain: true, packetOverride: changedUniform, suffix: '-changed' });
        check(consumed.data.equals(changedPacket.subarray(16)) && !consumed.data.equals(roundtrip.data), 'Frame uniform consumption control failed');
        const fallbackPacket = Buffer.alloc(144); fallbackPacket.writeUInt32LE(0xffffffff, 0);
        const fallbackUniform = buffer(144, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, fallbackPacket);
        const fallback = await run(probeName, { retain: true, packetOverride: fallbackUniform, suffix: '-fallback' });
        check(fallback.data.equals(roundtrip.data), 'Unmatched descriptor fallback failed');
        await save('framePacket.bin', packet);
      }
      const roots = await run('root', { retain: true }), textureRoots = await run(candidateRoot, { retain: true });
      check(roots.data.equals(textureRoots.data) && sha(roots.data) === '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36', 'Positive root identity failed');
      const changed = Buffer.from(queries); for (let at = 0; at < changed.length; at += 32) changed.fill(0, at + 16, at + 28);
      const changedResult = await run(candidateRoot, { retain: true, bytes: changed });
      const omitted = await run(candidateRoot, { retain: true, omitted: true });
      let positiveRoots = 0;
      for (let at = 0; at < roots.data.length; at += 4) {
        check(Number.isFinite(roots.data.readFloatLE(at)) && changedResult.data.readFloatLE(at) === -1.0, 'Root finite/direction control failed');
        check(omitted.data.readUInt32LE(at) === 0x7fc0a111, 'Omission poison failed');
        if (roots.data.readFloatLE(at) > 0) positiveRoots++;
      }
      check(positiveRoots === 5719, 'Positive coverage changed');
      if (queryCounters) {
        const analysis = analyzeReliefQueryCounters(textureRoots.counterBytes, roots.data);
        const changedAnalysis = analyzeReliefQueryCounters(changedResult.counterBytes, changedResult.data);
        check(changedAnalysis.totals[1] === 0, 'Zero-direction counter steps changed');
        const poisonWord = poison(1);
        check(omitted.counterBytes.every((value, i) => value === poisonWord[i % 4]), 'Omitted counters changed');
        await save('queries.bin', queries);
        result = { queryCounters: true, queries: queries.length / 32, positiveRoots, analysis, changedAnalysis,
          fieldBytes: field.length, fieldSha256: sha(field), rootSha256: sha(roots.data), samples: [] };
      } else {
        const reference = await run('reference', { retain: true }), textureReference = await run(candidateSky, { retain: true });
        check(reference.data.equals(textureReference.data)
          && sha(reference.data) === '02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d', 'Full sky color identity failed');
        const modes = ['root', candidateRoot, 'reference', candidateSky], samples = [];
        for (let round = 0; round < 20; round++) {
          const order = [...modes.slice(round % 4), ...modes.slice(0, round % 4)]; if (round % 2) order.reverse();
          for (const name of order) {
            const sample = await run(name), expected = name.endsWith('Root') || name === 'root' ? roots.data : reference.data;
            check(sample.data.equals(expected), 'Repeated output changed');
            if (round >= 10) samples.push({ round, name, gpuMs: sample.gpuMs });
          }
        }
        await save('queries.bin', queries);
        result = { fieldBytes: field.length, fieldSha256: sha(field),
          ...(rootContext ? { rootLocalContext: true } : frameUniform ? { frameUniform: { bytes: packet.length, descriptor: packet.readUInt32LE(0), sha256: sha(packet) } }
            : { texture: { format: 'r32uint', width, height, count } }),
          queries: queries.length / 32, positiveRoots, rootSha256: sha(roots.data), colorSha256: sha(reference.data), samples };
      }
    } catch (error) { errors.push(String(error)); }
    finally {
      try { const error = await device.popErrorScope(); if (error) errors.push(error.message); } catch (error) { errors.push(String(error)); }
      let completion; try { completion = device.queue.onSubmittedWorkDone(); await completion; } catch (error) { errors.push(String(error)); completion = Promise.resolve(); }
      for (const batch of batches) try { await batch.dispose(completion); } catch (error) { errors.push(String(error)); }
      for (const resource of owned) resource.destroy(); destroying = true; device.destroy(); await loss;
      device.removeEventListener('uncapturederror', uncaptured);
    }
    const report = { ...result, ok: errors.length === 0, errors, compileMs, artifacts, timestamps,
      performanceAccepted: false, fullSceneAccepted: false };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(report)); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(result => { if (!result.ok) process.exitCode = 1; }).catch(error => { console.error(error); process.exitCode = 1; });
}
