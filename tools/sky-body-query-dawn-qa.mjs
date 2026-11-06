// Captured numerical QA only: not an ordinary renderer or FPS benchmark.
import { readFile, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { isAbsolute, join } from 'node:path';
import { capturedScene } from './body-query-dawn-qa.mjs';
import { parseArgs, requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { parseExactSolarInputRays, solarRecordLayout } from './exact-solar-input-rays.mjs';
import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';
import { assembleBodyQueryModule, buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { createBodyQueryBatch } from '../rhi/webgpu-body-query-batch.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = b => createHash('sha256').update(b).digest('hex');
const originalPin = '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596';
const publishedPin = '3f8f7dcbf1c303aa2b64180b73f254762620a76d5a0e668b8f826e621e7b7c5e';
const resultLayout = { binding: 1, visibility: 4, buffer: { type: 'storage', minBindingSize: 4 } };

export function skyQueryReference(original, selector) {
  const entry = `
@group(3) @binding(1) var<storage, read_write> bodyQueryResults: array<f32>;
@compute @workgroup_size(64, 1, 1)
fn skyBodyQueryReferenceMain(@builtin(global_invocation_id) gid: vec3u) {
  let recordIndex = gid.x;
  if (gid.y != 0u || gid.z != 0u || glassTile.extent.x == 0u) { return; }
  if (recordIndex >= arrayLength(&specularStageRecords) || recordIndex >= arrayLength(&bodyQueryResults) / 2u) { return; }
  let local = vec3u(recordIndex % glassTile.extent.x, recordIndex / glassTile.extent.x, 0u);
  let pixel = glassTilePixel(local);
  if (u32(pixel.x) >= u32(uResolution().x) || u32(pixel.y) >= u32(uResolution().y)) { return; }
  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let leaf = specularStageRecords[recordIndex].leaf;
  if (!(leaf.hit.t < 0.0)) { return; }
  let localUp = normalize(uCamPos() - uBodyCenter());
  bodyQueryResults[recordIndex * 2u] = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, leaf.rd);
  if (u.atmosphereParams.z > 0.5) {
    let pos = uCamPos() + localUp * SURFACE_RAY_BIAS;
    let up = normalize(pos - uBodyCenter());
    bodyQueryResults[recordIndex * 2u + 1u] = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, normalize(u.sunDirIntensity.xyz));
  }
}
`;
  return assembleBodyQueryModule(original.code, selector, original.bindGroups, entry,
    'skyBodyQueryReferenceMain', [resultLayout]);
}

export async function main(args) {
  check(args.length === 5, 'Usage: PUBLISHED ORIGINAL SOLAR_INPUT ABSOLUTE_DAWN_MODULE EXISTING_ARTIFACT_DIR');
  const [publishedPath, originalPath, rayPath, modulePath, output] = args;
  parseArgs([publishedPath, 'd3d12', 'bodyQuery', modulePath]);
  check(isAbsolute(output) && (await stat(output)).isDirectory(), 'Existing absolute output directory required');
  const published = await capturedScene(publishedPath, publishedPin), original = await capturedScene(originalPath, originalPin);
  for (const [id, bytes] of published.buffers) check(bytes.equals(original.buffers.get(id)), 'Scene buffer mismatch');
  const rayStat = await stat(rayPath);
  check(rayStat.isFile() && rayStat.size >= 16 && rayStat.size <= 65 * 1024 * 1024, 'Bounded Solar input required');
  const loaded = await loadRayTransport('specular'), selector = loaded.window.EngineWgslModuleSelector;
  const prepare = original.metadata.manifest.stages[0], expand = original.metadata.manifest.stages[1];
  const layout = solarRecordLayout(loaded.builder, expand.code);
  const parsed = parseExactSolarInputRays(await readFile(rayPath), { captureSha256: originalPin,
    stageSha256: sha(prepare.code), expandStageSha256: sha(expand.code), tileIndex: 5,
    tile: original.metadata.transport.plan.tiles[5], layout });
  const gather = buildSkyBodyQueryGather(published.stage.code, selector, published.stage.bindGroups);
  const root = buildBodyQueryStage(published.stage.code, selector, published.stage.bindGroups, { readiness: true });
  const reference = skyQueryReference(original.stage, selector);
  const badTag = { ...gather, code: gather.code.replaceAll('= bodyQueryAdmission.tag;', '= bodyQueryAdmission.tag + 1u;') };
  const towardBody = { ...gather, code: gather.code.replace('bodyQueries[slot].direction = leaf.rd;',
    'bodyQueries[slot].direction = -normalize(pos - uBodyCenter());') };
  check(badTag.code !== gather.code, 'Wrong-generation mutation required');
  const phase = (event, details = {}) => console.log(JSON.stringify({ event, ...details }));
  phase('fixture-validated', { input: parsed.summary, sourceHashes: Object.fromEntries(
    Object.entries({ gather, root, reference, badTag, towardBody }).map(([k, v]) => [k, sha(v.code)])) });
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
  const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
  check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
  const device = await adapter.requestDevice({ requiredLimits: requiredLimits(root, adapter.limits) });
  phase('device-created', { adapter: adapter.info.description });
  const owned = [], batches = [], errors = [], artifacts = [], pipelines = {}, timings = {};
  let destroying = false;
  const uncaptured = e => errors.push(e.error?.message || String(e));
  device.addEventListener('uncapturederror', uncaptured);
  const loss = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(`Device lost: ${info.message}`); });
  device.pushErrorScope('validation');
  let result;
  const buffer = (size, usage, bytes) => {
    const b = device.createBuffer({ size, usage }); owned.push(b);
    if (bytes) device.queue.writeBuffer(b, 0, bytes); return b;
  };
  try {
    for (const [name, stage] of Object.entries({ gather, root, reference, badTag, towardBody })) {
      phase('pipeline-start', { name });
      const layouts = stage.bindGroups.map(d => device.createBindGroupLayout(d));
      const module = device.createShaderModule({ code: stage.code });
      const info = await module.getCompilationInfo();
      check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
      const start = performance.now();
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint: stage.entryPoint } });
      timings[name] = performance.now() - start; pipelines[name] = { pipeline, layouts, stage };
      phase('pipeline-ready', { name, milliseconds: timings[name] });
    }
    const resources = new Map();
    for (const [id, bytes] of published.buffers) resources.set(id, buffer(bytes.length,
      (id === 'group0:0' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST, bytes));
    const records = buffer(parsed.rawRecords.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, parsed.rawRecords);
    resources.set('group2:0', records);
    // Only this tile is replayed: use its exact geometry with dynamic offset zero.
    const tile = parsed.metadata.tile;
    resources.set('group2:1', buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      new Uint32Array([tile.x, tile.y, tile.width, tile.height])));
    const sceneGroups = name => pipelines[name].stage.bindGroups.slice(0, 3).map((g, index) => device.createBindGroup({
      layout: pipelines[name].layouts[index], entries: g.entries.map(e => ({ binding: e.binding,
        resource: { buffer: resources.get(`group${index}:${e.binding}`) } })) }));
    const groups = Object.fromEntries(Object.keys(pipelines).map(name => [name, sceneGroups(name)]));
    const count = tile.width * tile.height * 2;
    const target = original.metadata.output?.find(o => o.id === 'group1:9')?.descriptor;
    check(target?.kind === 'texture' && Number.isInteger(target.width) && Number.isInteger(target.height), 'Captured output viewport required');
    const identity = { snapshotKey: {}, viewKey: {}, frameIndex: 217 };
    const options = name => ({ pipeline: pipelines[name].pipeline, sceneBindGroups: groups[name], device, identity,
      dynamicOffsets: [[], [], name === 'root' ? [] : [0]] });
    const save = async (name, bytes) => {
      await writeFile(join(output, name), bytes, { flag: 'wx' }); artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) });
    };
    const run = async name => {
      phase('dispatch-start', { name });
      const batch = createBodyQueryBatch({ device, identity, queryCount: count, generationTag: 7,
        viewport: [target.width, target.height] }); batches.push(batch);
      phase('batch-created', { name });
      const encoder = device.createCommandEncoder();
      if (name === 'reference' || name === 'omitted') {
        const which = name === 'reference' ? 'reference' : 'root';
        const p = pipelines[which].pipeline, pass = encoder.beginComputePass();
        pass.setPipeline(p); groups[which].forEach((g, i) => pass.setBindGroup(i, g, i === 2 && which === 'reference' ? [0] : []));
        const entries = [{ binding: 1, resource: { buffer: batch.results } }];
        if (which === 'root') entries.push({ binding: 0, resource: { buffer: batch.requests } },
          { binding: 2, resource: { buffer: batch.ready } }, { binding: 3, resource: { buffer: batch.admission } });
        pass.setBindGroup(3, device.createBindGroup({ layout: p.getBindGroupLayout(3), entries }));
        pass.dispatchWorkgroups(Math.ceil((which === 'reference' ? count / 2 : count) / 64)); pass.end();
      } else {
        batch.encodeProducer(encoder, { ...options(name === 'badTag' ? 'badTag' : name === 'towardBody' ? 'towardBody' : 'gather'), producerCount: count / 2 });
        batch.encode(encoder, options('root'));
      }
      phase('dispatch-encoded', { name });
      const readbacks = [batch.results, batch.ready, batch.requests].map((b, i) => {
        const size = [count * 4, count * 4, count * 32][i];
        const target = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        encoder.copyBufferToBuffer(b, 0, target, 0, size); return target;
      });
      device.queue.submit([encoder.finish()]); const completion = device.queue.onSubmittedWorkDone(); await completion;
      phase('dispatch-complete', { name });
      const bytes = [];
      for (const b of readbacks) { await b.mapAsync(GPUMapMode.READ); bytes.push(Buffer.from(new Uint8Array(b.getMappedRange()))); b.unmap(); }
      await batch.dispose(completion);
      for (const [i, suffix] of ['roots', 'ready', 'requests'].entries()) await save(`${name}-${suffix}.bin`, bytes[i]);
      phase('dispatch-readback-complete', { name });
      return bytes;
    };
    const [expected] = await run('reference'), [actual, ready, requests] = await run('gather');
    let mismatches = 0, publishedSlots = 0, positiveRoots = 0, nonfinite = 0, directionsMatched = 0;
    for (let i = 0; i < count; i++) {
      const value = actual.readUInt32LE(i * 4);
      if (value !== expected.readUInt32LE(i * 4)) mismatches++;
      if (ready.readUInt32LE(i * 4) === 7) {
        publishedSlots++; if (!Number.isFinite(actual.readFloatLE(i * 4))) nonfinite++;
        if (actual.readFloatLE(i * 4) > 0) positiveRoots++;
        if (i % 2 === 0) {
          const offset = (i / 2) * layout.recordStride + layout.leafDirectionOffset;
          if (requests.subarray(i * 32 + 16, i * 32 + 28).equals(parsed.rawRecords.subarray(offset, offset + 12))) directionsMatched++;
        }
      }
    }
    const [omitted] = await run('omitted'), [wrongTag] = await run('badTag'), [changed] = await run('towardBody');
    const allPoison = bytes => { for (let i = 0; i < count; i++) if (bytes.readUInt32LE(i * 4) !== 0x7fc0a111) return false; return true; };
    let changedPositiveViewRoots = 0;
    for (const i of parsed.skyRecordIndices) if (Number.isFinite(changed.readFloatLE(i * 8)) && changed.readFloatLE(i * 8) > 0) changedPositiveViewRoots++;
    result = { mismatches, publishedSlots, positiveRoots, nonfinite, directionsMatched, changedPositiveViewRoots,
      omissionVerified: allPoison(omitted), wrongTagVerified: allPoison(wrongTag),
      expectedSha256: sha(expected), actualSha256: sha(actual), inputSummary: parsed.summary };
    check(mismatches === 0 && nonfinite === 0 && directionsMatched === parsed.summary.skyRecords
      && directionsMatched > 0 && publishedSlots === directionsMatched * 2
      && changedPositiveViewRoots === directionsMatched && !changed.equals(actual)
      && result.omissionVerified && result.wrongTagVerified, 'GPU numerical/readiness gate failed');
  } catch (error) { errors.push(String(error)); }
  finally {
    try { const e = await device.popErrorScope(); if (e) errors.push(e.message); } catch (e) { errors.push(String(e)); }
    let completion;
    try { completion = device.queue.onSubmittedWorkDone(); await completion; } catch (e) { errors.push(String(e)); completion = Promise.resolve(); }
    for (const b of batches) try { await b.dispose(completion); } catch (e) { errors.push(String(e)); }
    for (const b of owned) b.destroy();
    destroying = true; device.destroy(); await loss; device.removeEventListener('uncapturederror', uncaptured);
  }
  const report = { ...result, ok: errors.length === 0, errors, timings, artifacts,
    adapter: adapter.info.description, backend: 'd3d12', compileOnly: false, performanceAccepted: false, imageAccepted: false };
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report)); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
}
