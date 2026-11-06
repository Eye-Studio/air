// Standalone numerical QA, not a scene renderer or performance benchmark.
import { open, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readCaptureMetadata, parseArgs, requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { parseExactReliefRays, rayRecordLayout } from './exact-relief-rays.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { createBodyQueryBatch } from '../rhi/webgpu-body-query-batch.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
const publishedPin = '3f8f7dcbf1c303aa2b64180b73f254762620a76d5a0e668b8f826e621e7b7c5e';
const originalPin = '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596';
const rayPins = {
  dx12: ['2bb70f552b725e816b4ce323bf2b9de3e794ded4ced3732a8c1f0d1cddce353b', '0465511cd97043067508bef5a829d7ea0dbd8e034feafdfc582caa7fb316157b'],
  vulkan: ['c96870892fde8986852cf1be351f2a580495085ba36d2e8b866bef34406ec626', 'dd8ca82bc819bd3ef08b07a234a833e46402521486575b005ae70e7d3303011c'],
};

async function readExactly(handle, size, position) {
  const bytes = Buffer.alloc(size); let done = 0;
  while (done < size) {
    const { bytesRead } = await handle.read(bytes, done, size - done, position + done);
    check(bytesRead > 0, 'Truncated fixture'); done += bytesRead;
  }
  return bytes;
}

export function sceneBufferParts(metadata, payloadBytes, ids = ['group0:0', 'group0:16', 'group0:18']) {
  check(Array.isArray(metadata.inputs), 'Captured inputs required');
  check(Array.isArray(ids) && ids.length > 0 && ids.length <= 5 && new Set(ids).size === ids.length
    && Array.from(ids).every(id => typeof id === 'string' && /^group0:(0|1|6|16|18)$/.test(id)), 'Bounded scene input IDs required');
  return ids.map(id => {
    const entries = metadata.inputs.filter(input => input.id === id);
    check(entries.length === 1, 'Unique scene input required');
    const { descriptor: d, parts } = entries[0];
    check(d?.kind === 'buffer' && d.offset === 0 && Number.isSafeInteger(d.size) && d.size > 0
      && d.size % 4 === 0 && d.size <= 32 * 1024 * 1024 && parts?.length === 1, 'Bounded scene buffer required');
    const part = parts[0];
    check(Number.isSafeInteger(part.offset) && part.offset >= 0 && part.offset % 4 === 0
      && part.byteLength === d.size && part.offset + d.size <= payloadBytes, 'Scene buffer payload extent');
    return { id, offset: part.offset, size: d.size };
  });
}

export async function capturedScene(path, pin, ids) {
  const handle = await open(path, 'r');
  try {
    // Keep one descriptor for metadata, selected bytes and full-file attestation.
    const capture = await readCaptureMetadata(path, 'specularSolarLighting', async () => ({
      stat: () => handle.stat(), read: (...args) => handle.read(...args), close: async () => {},
    }));
    const parts = sceneBufferParts(capture.metadata, capture.payloadBytes, ids), buffers = new Map();
    for (const part of parts) buffers.set(part.id, await readExactly(handle, part.size, 16 + capture.metadataBytes + part.offset));
    const digest = createHash('sha256'), chunk = Buffer.alloc(1024 * 1024);
    let position = 0;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, position);
      if (!bytesRead) break;
      position += bytesRead; digest.update(chunk.subarray(0, bytesRead));
      check(position <= 512 * 1024 * 1024, 'Capture hash extent limit');
    }
    check(digest.digest('hex') === pin, 'Pinned capture required');
    return { ...capture, buffers, captureSHA256: pin };
  } finally { await handle.close(); }
}

export function packBodyQueryBytes(rawRecords, rays, layout) {
  check(Buffer.isBuffer(rawRecords) && Array.isArray(rays) && rays.length > 0 && rays.length <= 65536, 'Bounded exact rays required');
  const result = new Uint8Array(rays.length * 32);
  rays.forEach((ray, index) => {
    check(Number.isSafeInteger(ray.index) && ray.index >= 0, 'Valid record index required');
    const start = ray.index * layout.recordStride;
    for (const [offset, target] of [[layout.originOffset, 0], [layout.directionOffset, 16]]) {
      check(Number.isSafeInteger(offset) && offset >= 0 && offset % 4 === 0 && offset + 12 <= layout.recordStride
        && start + offset + 12 <= rawRecords.length, 'Ray byte extent');
      result.set(rawRecords.subarray(start + offset, start + offset + 12), index * 32 + target);
    }
  });
  return result;
}

export function bodyQueryReferenceSource(stage, selector, layout) {
  check(layout.recordStride === 384 && layout.isSpecularOffset === 0 && layout.applyReflectionOffset === 16
    && layout.originOffset === 64 && layout.directionOffset === 80, 'Audited Prepare ABI required');
  const entry = selector.functionRange(stage.code, 'bodyQueryMain');
  const reference = `fn bodyQueryMain(@builtin(global_invocation_id) gid: vec3u) {
  let count = min(arrayLength(&bodyQueryResults), arrayLength(&bodyQueries) / 12u);
  if (gid.x >= count) { return; }
  let base = gid.x * 12u;
  let flags = bodyQueries[base];
  bodyQueryResults[gid.x] = -2.0;
  if (flags.origin.x < 0.5 || flags.direction.x < 0.5) { return; }
  let ray = bodyQueries[base + 2u];
  bodyQueryResults[gid.x] = intersectGravityBody(ray.origin, ray.direction);
}`;
  return { ...stage, code: stage.code.slice(0, entry.start) + reference + stage.code.slice(entry.end) };
}

export async function loadBodyQueryFixture(publishedPath, originalPath, rayPath) {
  const published = await capturedScene(publishedPath, publishedPin);
  const original = await capturedScene(originalPath, originalPin);
  for (const [id, data] of published.buffers) check(data.equals(original.buffers.get(id)), 'Original/published scene buffer mismatch');
  const handle = await open(rayPath, 'r'); let bytes;
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.size >= 16 && stat.size <= 65 * 1024 * 1024, 'Bounded ray dump required');
    bytes = await readExactly(handle, stat.size, 0);
  } finally { await handle.close(); }
  const { builder, window } = await loadRayTransport('specular');
  const prepare = original.metadata.manifest.stages[0];
  const layout = rayRecordLayout(builder, prepare.code);
  const parsed = parseExactReliefRays(bytes, { captureSha256: originalPin, stageSha256: sha(prepare.code),
    tileIndex: 5, tile: original.metadata.transport.plan.tiles[5], layout });
  const pin = rayPins[parsed.metadata.backend];
  check(parsed.summary.activeRays === 11463 && pin?.[0] === parsed.summary.exactRaySha256
    && pin[1] === parsed.summary.payloadSha256, 'Pinned exact GPU ray fixture required');
  const rawRecords = bytes.subarray(16 + bytes.readUInt32LE(8));
  const selector = window.EngineWgslModuleSelector;
  const query = buildBodyQueryStage(published.stage.code, selector, published.stage.bindGroups);
  const reference = bodyQueryReferenceSource(buildBodyQueryStage(original.stage.code, selector, original.stage.bindGroups), selector, layout);
  check(JSON.stringify(query.bindGroups) === JSON.stringify(reference.bindGroups), 'Reference/query layout mismatch');
  return { published, original, parsed, rawRecords, queryBytes: packBodyQueryBytes(rawRecords, parsed.rays, layout), query, reference };
}

export async function executeBodyQueryQa(gpu, fixture, { saveArtifacts } = {}) {
  check(saveArtifacts === undefined || typeof saveArtifacts === 'function', 'Artifact callback required');
  const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
  check(adapter?.info?.isFallbackAdapter === false, 'Explicit hardware adapter required');
  const adapterInfo = Object.fromEntries(['vendor', 'device', 'description', 'isFallbackAdapter'].map(key => [key, adapter.info[key]]));
  const device = await adapter.requestDevice({ requiredLimits: requiredLimits(fixture.query, adapter.limits) });
  const errors = [], diagnostics = [], owned = [], batches = [], timings = {};
  let destroying = false, result;
  const uncaptured = event => errors.push(`Uncaptured: ${event.error?.message}`);
  device.addEventListener('uncapturederror', uncaptured);
  const lost = device.lost.then(info => {
    if (!(destroying && info.reason === 'destroyed')) errors.push(`Device lost: ${info.reason}: ${info.message}`);
  }, error => errors.push(`Device lost: ${error}`));
  device.pushErrorScope('validation');
  try {
    const layouts = fixture.query.bindGroups.map(d => device.createBindGroupLayout(d));
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: layouts });
    const compile = async (stage, name) => {
      const module = device.createShaderModule({ code: stage.code });
      const info = await module.getCompilationInfo();
      diagnostics.push(...info.messages.map(m => ({ type: m.type, message: m.message })));
      check(!info.messages.some(m => m.type === 'error'), 'Shader diagnostics');
      const start = performance.now();
      const pipeline = await device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint: stage.entryPoint } });
      timings[name] = performance.now() - start; return pipeline;
    };
    const queryPipeline = await compile(fixture.query, 'queryPipelineMs');
    const referencePipeline = await compile(fixture.reference, 'referencePipelineMs');
    const resources = new Map();
    for (const [id, data] of fixture.published.buffers) {
      const buffer = device.createBuffer({ size: data.length, usage: (id === 'group0:0' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST });
      owned.push(buffer); device.queue.writeBuffer(buffer, 0, data); resources.set(id, buffer);
    }
    const sceneBindGroups = fixture.query.bindGroups.slice(0, 3).map((layout, group) => device.createBindGroup({ layout: layouts[group],
      entries: layout.entries.map(e => ({ binding: e.binding, resource: { buffer: resources.get(`group${group}:${e.binding}`) } })) }));
    const identity = { snapshotKey: Object.freeze({}), viewKey: Object.freeze({}), frameIndex: 217 };
    const run = async (queryBytes, pipeline, omit = false) => {
      const batch = createBodyQueryBatch({ device, identity, queryBytes }); batches.push(batch);
      const readback = device.createBuffer({ size: batch.byteSizes.results, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      owned.push(readback);
      const encoder = device.createCommandEncoder();
      if (!omit) batch.encode(encoder, { pipeline, sceneBindGroups, device, identity });
      encoder.copyBufferToBuffer(batch.results, 0, readback, 0, batch.byteSizes.results);
      device.queue.submit([encoder.finish()]);
      const completion = device.queue.onSubmittedWorkDone();
      await completion; await readback.mapAsync(GPUMapMode.READ);
      const bytes = Buffer.from(new Uint8Array(readback.getMappedRange()));
      readback.unmap(); await batch.dispose(completion); return bytes;
    };
    const reference = await run(new Uint8Array(fixture.rawRecords), referencePipeline);
    const actual = await run(fixture.queryBytes, queryPipeline);
    let mismatches = 0, nonfinite = 0, positiveRoots = 0;
    for (const [i, ray] of fixture.parsed.rays.entries()) {
      if (actual.readUInt32LE(i * 4) !== reference.readUInt32LE(ray.index * 4)) mismatches++;
      const value = actual.readFloatLE(i * 4); if (!Number.isFinite(value)) nonfinite++;
      if (value > 0) positiveRoots++;
    }
    const changedBytes = fixture.queryBytes.slice();
    for (let i = 0; i < fixture.parsed.rays.length; i++) changedBytes.fill(0, i * 32 + 16, i * 32 + 28);
    const changed = await run(changedBytes, queryPipeline);
    const omitted = await run(fixture.queryBytes, queryPipeline, true);
    let changedMisses = 0, omittedPoison = 0;
    for (let i = 0; i < fixture.parsed.rays.length; i++) {
      if (changed.readFloatLE(i * 4) === -1) changedMisses++;
      if (omitted.readUInt32LE(i * 4) === 0x7fc0a111) omittedPoison++;
    }
    result = { queryCount: fixture.parsed.rays.length, referenceRecords: fixture.parsed.summary.records,
      mismatches, nonfinite, positiveRoots, changedMisses, omittedPoison,
      numericVerified: mismatches === 0 && nonfinite === 0,
      changedInputsVerified: positiveRoots > 0 && changedMisses === fixture.parsed.rays.length && !changed.equals(actual),
      omissionVerified: omittedPoison === fixture.parsed.rays.length,
      outputSHA256: sha(actual), referenceSHA256: sha(reference), changedSHA256: sha(changed), omittedSHA256: sha(omitted) };
    if (saveArtifacts) {
      const indices = Buffer.alloc(fixture.parsed.rays.length * 4);
      fixture.parsed.rays.forEach((ray, index) => indices.writeUInt32LE(ray.index, index * 4));
      result.artifacts = await saveArtifacts({ 'queries.bin': Buffer.from(fixture.queryBytes), 'ray-indices.bin': indices,
        'queued-roots.bin': actual, 'reference-roots.bin': reference, 'changed-roots.bin': changed, 'omitted-roots.bin': omitted });
    }
  } catch (error) { errors.push(String(error)); }
  finally {
    try { const validation = await device.popErrorScope(); if (validation) errors.push(`Validation: ${validation.message}`); }
    catch (error) { errors.push(`Validation scope: ${error}`); }
    let completion;
    try { completion = device.queue.onSubmittedWorkDone(); await completion; }
    catch (error) { errors.push(`Queue completion: ${error}`); completion = Promise.resolve(); }
    for (const batch of batches) { try { await batch.dispose(completion); } catch (error) { errors.push(`Dispose: ${error}`); } }
    for (const buffer of owned) { try { buffer.destroy(); } catch (error) { errors.push(`Buffer disposal: ${error}`); } }
    destroying = true; device.destroy(); await lost;
    device.removeEventListener('uncapturederror', uncaptured);
  }
  return { ok: errors.length === 0 && !diagnostics.some(d => d.type === 'error')
    && result?.numericVerified === true && result?.changedInputsVerified === true && result?.omissionVerified === true,
    ...result, adapterInfo, errors, diagnostics, timings, backend: 'd3d12', stage: 'bodyQuery', entryPoint: 'bodyQueryMain',
    sourceMode: 'body-query-runtime-qa', dumpShaders: false, compileOnly: false, image: false, fps: null,
    wholeSceneQualityAccepted: false, performanceAccepted: false };
}

export async function main(args) {
  check(args.length === 4 || args.length === 5, 'Usage: PUBLISHED.airspc ORIGINAL.airspc EXACT.airrays ABSOLUTE_WEBGPU_INDEX_JS [EXISTING_ARTIFACT_DIRECTORY]');
  const [published, original, rays, modulePath, artifactDirectory] = args;
  parseArgs([published, 'd3d12', 'bodyQuery', modulePath]);
  if (artifactDirectory !== undefined) check(isAbsolute(artifactDirectory) && (await stat(artifactDirectory)).isDirectory(), 'Existing absolute artifact directory required');
  const fixture = await loadBodyQueryFixture(published, original, rays);
  console.log(JSON.stringify({ event: 'provenance', backend: 'd3d12', stage: 'bodyQuery', entryPoint: 'bodyQueryMain',
    sourceMode: 'body-query-runtime-qa', selectedCodeSHA256: sha(fixture.query.code), referenceCodeSHA256: sha(fixture.reference.code),
    captureSHA256: publishedPin, originalCaptureSHA256: originalPin, exactRays: fixture.parsed.summary,
    dumpShaders: false, compileOnly: false, image: false, fps: null }));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const gpu = api.create(dawnCreateOptions('d3d12'));
  const saveArtifacts = artifactDirectory === undefined ? undefined : async artifacts => {
    const manifest = [];
    for (const [name, bytes] of Object.entries(artifacts)) {
      await writeFile(join(artifactDirectory, name), bytes, { flag: 'wx' });
      manifest.push({ name, bytes: bytes.length, sha256: sha(bytes) });
    }
    return manifest;
  };
  const result = await executeBodyQueryQa(gpu, fixture, { saveArtifacts });
  console.log(JSON.stringify(result)); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(result => { if (!result.ok) process.exitCode = 1; })
    .catch(error => { console.error(error); process.exitCode = 1; });
}
