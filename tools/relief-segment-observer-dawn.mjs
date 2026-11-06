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
import { analyzePointCoordinateReadback } from './relief-point-coordinate-observer-cases.mjs';
import { analyzePointSampleReadback } from './relief-point-sample-observer.mjs';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { analyzeGeographicReadback } from './relief-geographic-observer-cases.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const poison = size => Buffer.from(new Uint32Array(size / 4).fill(0x7fc0a111).buffer);

export async function main(args) {
  const geography = args.at(-1) === '--geography';
  if (geography) args = args.slice(0, -1);
  const samples = args.at(-1) === '--samples';
  if (samples) args = args.slice(0, -1);
  const coordinates = args.at(-1) === '--coordinates';
  if (coordinates) args = args.slice(0, -1);
  check(!samples || coordinates, 'Point samples require coordinate mode');
  check(!geography || samples, 'Geography requires point sample mode');
  check(args.length === 6, 'PUBLISHED ORIGINAL SOLAR_INPUT ABSOLUTE_DAWN_MODULE OUTPUT PINNED_QUERIES required');
  const [publishedPath, originalPath, rayPath, modulePath, output, queryPath] = args;
  check(isAbsolute(modulePath) && isAbsolute(output) && (await stat(output)).isDirectory(), 'Local module/output required');
  check((await stat(queryPath)).size === 366816 && sha(await readFile(queryPath)) === '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d', 'Pinned selected queries required');
  const cohortBytes = gunzipSync(await readFile(new URL('../docs/evidence/relief-segment-cover-20261106/cohort.json.gz', import.meta.url)),
    { maxOutputLength: 1024 * 1024 });
  check(sha(cohortBytes) === 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 'Pinned numerical cover required');
  const { published, selector } = await loadSkyQueryFixture(publishedPath, originalPath, rayPath,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const stage = buildReliefSegmentObserverStage(published.stage, selector, { coordinates, samples, geography });
  const stride = stage.manifest.outputStride;
  const fieldBytes = published.buffers.get('group0:18');
  const descriptor = fieldBytes.readFloatLE(15 * 4);
  check(Number.isInteger(descriptor) && descriptor >= 16 && (descriptor + 36) * 4 <= fieldBytes.length,
    'Complete captured actor frame required');
  const frameBytes = fieldBytes.subarray((descriptor + 4) * 4, (descriptor + 36) * 4);
  const frame = Object.freeze(Array.from({ length: 32 }, (_, i) => frameBytes.readFloatLE(i * 4)));
  let pointSource = null, reliefSnapshot = null;
  if (samples) {
    const floats = new Float32Array(fieldBytes.length / 4);
    for (let i = 0; i < floats.length; i++) floats[i] = fieldBytes.readFloatLE(i * 4);
    reliefSnapshot = prepareCapturedHeightHierarchies(floats);
    pointSource = reliefSnapshot.sources.actor;
  }
  const uniform = published.buffers.get('group0:0');
  const vector = i => [0, 1, 2, 3].map(k => uniform.readFloatLE(i * 16 + k * 4));
  const worldFrame = { radius: vector(22)[1], cameraHeight: vector(14)[3], cameraPosition: vector(1).slice(0, 3), bodyCenter: vector(14).slice(0, 3) };
  const compact = (bytes, size) => Buffer.concat(Array.from({ length: bytes.length / stride },
    (_, i) => bytes.subarray(i * stride, i * stride + size)));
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
    let destroying = false, analysis = null, coordinateAnalysis = null, changedCoordinateAnalysis = null;
    let sampleAnalysis = null, changedSampleAnalysis = null;
    let geographicAnalysis = null, changedGeographicAnalysis = null;
    let pipelineMs = null, changedFields = 0, changedCoordinates = 0;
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
        const size = (prepared.cases.length + 4) * stride;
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
      const fieldOutput = coordinates ? compact(normal, 16) : normal;
      analysis = analyzeSegmentObserverReadback(prepared.cases, fieldOutput, model);
      check(analysis.violations === 0 && analysis.clearUnsafe === 0, 'Observed field support violation');
      if (coordinates) {
        coordinateAnalysis = analyzePointCoordinateReadback(prepared.cases, samples ? compact(normal, 32) : normal, frame);
        check(coordinateAnalysis.positionEscapes === 0 && coordinateAnalysis.coordinateEscapes === 0,
          'Actual WGSL coordinate/position escaped the operation-tree envelope');
      }
      if (samples) {
        sampleAnalysis = analyzePointSampleReadback(prepared.cases.length, geography ? compact(normal, 48) : normal, pointSource);
        check(sampleAnalysis.heightEscapes === 0 && sampleAnalysis.weightEscapes === 0, 'Observed point sample escaped envelope');
      }
      const checkGeography = result => {
        for (const key of ['positionEscapes', 'directionEscapes', 'latitudeEscapes', 'longitudeEscapes', 'parentEscapes', 'compositionEscapes']) {
          check(result[key] === 0, 'Observed geographic/composition escape: ' + key);
        }
      };
      if (geography) {
        geographicAnalysis = analyzeGeographicReadback(prepared.cases, normal, reliefSnapshot, worldFrame);
        checkGeography(geographicAnalysis);
      }
      const changed = Buffer.from(prepared.bytes);
      for (let at = 0; at < changed.length; at += 32) changed.writeFloatLE(changed.readFloatLE(at + 4) + 16, at + 4);
      await save('changed-inputs.bin', changed);
      const changedOutput = await run(changed, 'changed.bin');
      check(changedOutput.subarray(prepared.cases.length * stride).equals(poison(4 * stride)), 'Changed-input tail poison failed');
      for (let i = 0; i < prepared.cases.length; i++) {
        for (let lane = 0; lane < stride / 4; lane++) check(Number.isFinite(changedOutput.readFloatLE(i * stride + lane * 4)), 'Nonfinite changed-input observation');
        if (normal.readUInt32LE(i * stride + 12) !== changedOutput.readUInt32LE(i * stride + 12)) changedFields++;
        if (coordinates && !normal.subarray(i * stride + 16, i * stride + 24)
          .equals(changedOutput.subarray(i * stride + 16, i * stride + 24))) changedCoordinates++;
      }
      check(changedFields > 0, 'Changed-input field control failed');
      let changedCases = null;
      if (coordinates) {
        check(changedCoordinates > 0, 'Changed-input coordinate control failed');
        changedCases = prepared.cases.map((sample, i) => ({ ...sample,
          origin: sample.origin.map((v, lane) => lane === 1 ? changed.readFloatLE(i * 32 + 4) : v) }));
        changedCoordinateAnalysis = analyzePointCoordinateReadback(changedCases, samples ? compact(changedOutput, 32) : changedOutput, frame);
        check(changedCoordinateAnalysis.positionEscapes === 0 && changedCoordinateAnalysis.coordinateEscapes === 0,
          'Changed-input coordinate/position escaped the operation-tree envelope');
      }
      if (samples) {
        changedSampleAnalysis = analyzePointSampleReadback(prepared.cases.length, geography ? compact(changedOutput, 48) : changedOutput, pointSource);
        check(changedSampleAnalysis.heightEscapes === 0 && changedSampleAnalysis.weightEscapes === 0, 'Changed point sample escaped envelope');
      }
      if (geography) {
        changedGeographicAnalysis = analyzeGeographicReadback(changedCases, changedOutput, reliefSnapshot, worldFrame);
        checkGeography(changedGeographicAnalysis);
      }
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
      ...(coordinates ? { coordinateAnalysis, changedCoordinateAnalysis, changedCoordinates, frameSha256: sha(frameBytes), outputStride: stride } : {}),
      ...(samples ? { sampleAnalysis, changedSampleAnalysis } : {}),
      ...(geography ? { geographicAnalysis, changedGeographicAnalysis, worldFrame } : {}),
      adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture, device: adapter.info.device, description: adapter.info.description },
      stageSha256: sha(stage.code), cohortSha256: sha(cohortBytes), canRejectRay: false, performanceAccepted: false, fullSceneAccepted: false };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ ok: report.ok, errors, samples: report.samples, analysis, changedFields,
      ...(coordinates ? { coordinateAnalysis, changedCoordinateAnalysis, changedCoordinates } : {}),
      ...(samples ? { sampleAnalysis, changedSampleAnalysis } : {}),
      ...(geography ? { geographicAnalysis, changedGeographicAnalysis } : {}) })); return report;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(error => { console.error(error); process.exitCode = 1; });
}
