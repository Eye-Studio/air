import { readFile, writeFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSkyQueryFixture } from './sky-query-fixture.mjs';
import { requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { prepareReliefCoreSourceCover, exportReliefCoreSourceGrid } from './relief-core-source-cover.mjs';
import { buildReliefCoreGridStage } from './relief-core-grid-stage.mjs';
import { buildReliefCoreRectangleStage } from './relief-core-rectangle-stage.mjs';
import { createReliefCoreRectangleCases, analyzeReliefCoreRectangleReadback } from './relief-core-rectangle-cases.mjs';
import { createReliefWorldDomainCases } from './relief-world-domain-cases.mjs';
import { createReliefCoreGridCases, analyzeReliefCoreGridReadback, coreGridPoison } from './relief-core-grid-cases.mjs';

const check = (ok, text) => { if (!ok) throw Error(text); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export async function cleanupReliefCoreGridDevice({ device, owned, lost, uncaptured, beginDestroy }) {
  const errors = [], cleanupErrors = [];
  const attempt = async (label, fn) => {
    try { await fn(); return true; } catch (error) { cleanupErrors.push(label + ': ' + String(error)); return false; }
  };
  await attempt('popErrorScope', async () => { const e = await device.popErrorScope(); if (e) errors.push(e.message); });
  await attempt('queue.onSubmittedWorkDone', () => device.queue.onSubmittedWorkDone());
  for (let i = 0; i < owned.length; i++) await attempt('buffer.destroy[' + i + ']', () => owned[i].destroy());
  await attempt('beginDestroy', beginDestroy);
  const destroyed = await attempt('device.destroy', () => device.destroy());
  if (destroyed) await attempt('device.lost', () => lost);
  await attempt('removeEventListener', () => device.removeEventListener('uncapturederror', uncaptured));
  return { errors, cleanupErrors };
}
export async function main(args) {
  const rectangleMode = args.at(-1) === '--rectangle';
  if (rectangleMode) args = args.slice(0, -1);
  check(args.length === 6, 'Six pinned wrapper arguments required');
  const [capture, original, rayDump, modulePath, output, queryPath] = args;
  check(isAbsolute(modulePath) && isAbsolute(output) && (await stat(output)).isDirectory(), 'Local module/output required');
  check(sha(await readFile(queryPath)) === '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d', 'Pinned wrapper query fixture required');
  const { published } = await loadSkyQueryFixture(capture, original, rayDump,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const raw = published.buffers.get('group0:18');
  check(sha(raw) === '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b', 'Actual source buffer required');
  const floats = new Float32Array(raw.length / 4);
  for (let i = 0; i < floats.length; i++) floats[i] = raw.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(floats), grid = exportReliefCoreSourceGrid(prepareReliefCoreSourceCover(snapshot));
  const gridBytes = Buffer.alloc(grid.values.byteLength);
  grid.values.forEach((value, i) => gridBytes.writeFloatLE(value, i * 4));
  check(sha(gridBytes) === '7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5', 'Exact prepared grid required');
  const load = async (name, pin) => {
    const bytes = gunzipSync(await readFile(new URL('../docs/evidence/relief-geographic-observer-20261107/' + name + '.bin.gz', import.meta.url)), { maxOutputLength: 1024 * 1024 });
    check(sha(bytes) === pin, 'Pinned actual 80B GPU records required'); return bytes;
  };
  const loadRectangle = async (path, pin) => {
    const bytes = gunzipSync(await readFile(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: 2 * 1024 * 1024 });
    check(sha(bytes) === pin, 'Pinned world-domain rectangle input required'); return bytes;
  };
  const prepared = rectangleMode ? createReliefCoreRectangleCases(
    await loadRectangle('relief-radial-domain-gpu-20261107/normal.bin.gz', 'b3880effc63d24af72d250d3d02daa2bd6ba115e4b4d670d50d07ad2d5000ca8'),
    createReliefWorldDomainCases(JSON.parse(await loadRectangle('relief-segment-cover-20261106/cohort.json.gz', 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d'))))
    : createReliefCoreGridCases(
      await load('normal', 'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957'),
      await load('changed', '15eddb6dded6ba9e0e78e7ff67dec2798070637f40ad5396f78027d4e8ed328d'));
  const analyze = rectangleMode ? analyzeReliefCoreRectangleReadback : analyzeReliefCoreGridReadback;
  const stage = (rectangleMode ? buildReliefCoreRectangleStage : buildReliefCoreGridStage)(grid), artifacts = [], errors = [], cleanupErrors = [], owned = [];
  const save = async (name, bytes) => { await writeFile(join(output, name), bytes, { flag: 'wx' }); artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) }); };
  await save('grid.bin', gridBytes); await save('inputs.bin', prepared.bytes);
  await save('stage.json', Buffer.from(JSON.stringify(stage) + '\n'));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
    const adapterInfo = Object.fromEntries(['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter']
      .filter(key => adapter.info[key] !== undefined).map(key => [key, adapter.info[key]]));
    const device = await adapter.requestDevice({ requiredLimits: requiredLimits(stage, adapter.limits) });
    let destroying = false, pipelineMs = null, analysis = null;
    const lost = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(info.message); });
    const uncaptured = e => errors.push(e.error?.message || String(e));
    device.addEventListener('uncapturederror', uncaptured); device.pushErrorScope('validation');
    const buffer = (size, usage, bytes) => { const b = device.createBuffer({ size, usage }); owned.push(b); if (bytes) device.queue.writeBuffer(b, 0, bytes); return b; };
    try {
      const layout = device.createBindGroupLayout(stage.bindGroups[0]);
      const shader = device.createShaderModule({ code: stage.code });
      const info = await shader.getCompilationInfo();
      check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
      const start = performance.now();
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module: shader, entryPoint: stage.entryPoint } });
      pipelineMs = performance.now() - start;
      const run = async (name, tableBytes, inputBytes, omitted = false) => {
        const size = (prepared.rows.length + 4) * 32;
        const table = buffer(tableBytes.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, tableBytes);
        const input = buffer(inputBytes.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, inputBytes);
        const result = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, coreGridPoison(size));
        const readback = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const encoder = device.createCommandEncoder();
        if (!omitted) {
          const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
          pass.setBindGroup(0, device.createBindGroup({ layout, entries: [
            { binding: 0, resource: { buffer: table } }, { binding: 1, resource: { buffer: input } }, { binding: 2, resource: { buffer: result } },
          ] })); pass.dispatchWorkgroups(Math.ceil(prepared.rows.length / 64)); pass.end();
        }
        encoder.copyBufferToBuffer(result, 0, readback, 0, size);
        device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
        await readback.mapAsync(GPUMapMode.READ); const bytes = Buffer.from(new Uint8Array(readback.getMappedRange())); readback.unmap();
        await save(name + '.bin', bytes); return bytes;
      };
      const normal = await run('normal', gridBytes, prepared.bytes), repeat = await run('repeat', gridBytes, prepared.bytes);
      check(normal.equals(repeat), 'Repeat output is not bit-identical');
      const normalAnalysis = analyze(grid, prepared.bytes, normal, prepared.rows);
      check(normalAnalysis.actualAccepted > 0 && normalAnalysis.boundaryAccepted > 0, 'No actual/boundary records consumed');
      const changedGrid = { ...grid, values: grid.values.slice() }, changedBytes = Buffer.from(gridBytes);
      for (let i = 0; i < changedGrid.values.length; i += 8) for (const k of [4, 5]) {
        changedGrid.values[i + k] = Math.fround(changedGrid.values[i + k] + 128);
        changedBytes.writeFloatLE(changedGrid.values[i + k], (i + k) * 4);
      }
      await save('changed-grid.bin', changedBytes);
      const changed = await run('changed', changedBytes, prepared.bytes);
      check(!normal.equals(changed), 'Changed table did not change output');
      const changedAnalysis = analyze(changedGrid, prepared.bytes, changed, prepared.rows, { checkObserved: false });
      check(changedAnalysis.accepted === normalAnalysis.accepted, 'Height-only mutation changed membership');
      let changedFieldRecords = 0;
      for (let i = 0; i < prepared.rows.length; i++) {
        check(normal.readFloatLE(i * 32 + 12) === changed.readFloatLE(i * 32 + 12)
          && normal.readFloatLE(i * 32 + 8) === changed.readFloatLE(i * 32 + 8), 'Height-only mutation changed per-record membership/cell');
        if (normal.readFloatLE(i * 32 + 12) === 1) {
          check(normal.readFloatLE(i * 32 + 16) !== changed.readFloatLE(i * 32 + 16)
            && normal.readFloatLE(i * 32 + 20) !== changed.readFloatLE(i * 32 + 20), 'Accepted field lanes ignored changed table');
          changedFieldRecords++;
        }
      }
      const invalidBytes = Buffer.from(gridBytes);
      for (let i = 0; i < grid.values.length; i += 8) { invalidBytes.writeFloatLE(40000, (i + 4) * 4); invalidBytes.writeFloatLE(-40000, (i + 5) * 4); }
      await save('invalid-grid.bin', invalidBytes);
      const invalid = await run('invalid', invalidBytes, prepared.bytes);
      const invalidAnalysis = analyze(grid, prepared.bytes, invalid, prepared.rows, { forceReject: true });
      const outsideBytes = Buffer.from(prepared.bytes);
      for (let i = 0; i < prepared.rows.length; i++) {
        const offset = rectangleMode ? i * 64 + 32 : i * 16;
        outsideBytes.writeFloatLE(-1, offset); outsideBytes.writeFloatLE(-1, offset + 4);
      }
      await save('outside-inputs.bin', outsideBytes);
      const outside = await run('outside', gridBytes, outsideBytes), omitted = await run('omitted', gridBytes, prepared.bytes, true);
      const outsideAnalysis = analyze(grid, outsideBytes, outside, prepared.rows, { forceReject: true });
      const omittedAnalysis = analyze(grid, prepared.bytes, omitted, prepared.rows, { omitted: true });
      analysis = { normal: normalAnalysis, changed: changedAnalysis, invalid: invalidAnalysis, outside: outsideAnalysis, omitted: omittedAnalysis,
        changedFieldRecords, repeatIdentical: true };
    } catch (error) { errors.push(String(error)); }
    finally {
      const cleanup = await cleanupReliefCoreGridDevice({ device, owned, lost, uncaptured, beginDestroy: () => { destroying = true; } });
      errors.push(...cleanup.errors); cleanupErrors.push(...cleanup.cleanupErrors);
    }
    const report = { ok: errors.length === 0 && cleanupErrors.length === 0, errors, cleanupErrors, analysis, pipelineMs, adapterInfo, artifacts,
      rectangleMode, sourceSha256: snapshot.logicalSha256, timestamps: false, canRejectRay: false, performanceAccepted: false,
      scope: rectangleMode ? 'GPU whole closed-rectangle union over retained actual GPU world-domain radial/projection; finite-parent conditional, no skip/cost acceptance'
        : 'Actual shared source-grid lookup/field bounds only; no world ray-domain traversal, skipping, root/image/FPS or ordinary acceptance' };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ ok: report.ok, errors, analysis, pipelineMs })); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
