import { readFile, writeFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSkyQueryFixture } from './sky-query-fixture.mjs';
import { requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildReliefWorldDomainStage } from './relief-world-domain-stage.mjs';
import { buildReliefRadialDomainStage } from './relief-radial-domain-stage.mjs';
import { encodeReliefRadialWorldFrame } from './relief-radial-world-frame.mjs';
import { analyzeReliefRadialReadback, compactReliefWorldPrefix } from './relief-radial-readback.mjs';
import { createReliefWorldDomainCases, analyzeReliefWorldDomainReadback } from './relief-world-domain-cases.mjs';
import { cleanupReliefCoreGridDevice } from './relief-core-grid-dawn.mjs';
import { coreGridPoison } from './relief-core-grid-cases.mjs';
const check = (ok, text) => { if (!ok) throw Error(text); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export async function main(args) {
  const radialMode = args.at(-1) === '--radial';
  if (radialMode) args = args.slice(0, -1);
  check(args.length === 6, 'Six pinned wrapper arguments required');
  const [capture, original, rayDump, modulePath, output, queryPath] = args;
  check(isAbsolute(modulePath) && isAbsolute(output) && (await stat(output)).isDirectory(), 'Local module/output required');
  check(sha(await readFile(queryPath)) === '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d', 'Pinned query fixture required');
  const { published } = await loadSkyQueryFixture(capture, original, rayDump,
    { sceneIds: ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18'] });
  const source = published.buffers.get('group0:18');
  check(sha(source) === '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b', 'Actual source buffer required');
  const d = source.readFloatLE(60);
  check(d === 2695220, 'Admitted source frame descriptor required');
  const frame = Float32Array.from({ length: 32 }, (_, i) => source.readFloatLE((d + 4 + i) * 4));
  const pins = {};
  const load = async (path, pin, maximum) => {
    const bytes = gunzipSync(await readFile(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: maximum });
    check(sha(bytes) === pin, 'Pinned world-domain input required: ' + path); pins[path] = pin; return bytes;
  };
  const cohort = JSON.parse(await load('relief-segment-cover-20261106/cohort.json.gz',
    'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 1024 * 1024));
  const observedCases = JSON.parse(await load('relief-geographic-observer-20261107/cases.json.gz',
    'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae', 2 * 1024 * 1024));
  const normal80B = await load('relief-geographic-observer-20261107/normal.bin.gz',
    'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957', 1024 * 1024);
  const changed80B = await load('relief-geographic-observer-20261107/changed.bin.gz',
    '15eddb6dded6ba9e0e78e7ff67dec2798070637f40ad5396f78027d4e8ed328d', 1024 * 1024);
  const prepared = createReliefWorldDomainCases(cohort), stage = (radialMode ? buildReliefRadialDomainStage : buildReliefWorldDomainStage)(frame), frameBytes = Buffer.alloc(128);
  const scene = published.buffers.get('group0:0');
  const radialFrame = radialMode ? encodeReliefRadialWorldFrame({
    cameraPosition: [0, 1, 2].map(k => scene.readFloatLE(16 + k * 4)),
    cameraHeight: scene.readFloatLE(14 * 16 + 12),
    bodyCenter: [0, 1, 2].map(k => scene.readFloatLE(14 * 16 + k * 4)),
    radius: scene.readFloatLE(22 * 16 + 4),
  }).bytes : null;
  const rawOutputs = new Map();
  let radialAnalysis = null, radialFrameChanged = 0;
  frame.forEach((value, i) => frameBytes.writeFloatLE(value, i * 4));
  const artifacts = [], errors = [], cleanupErrors = [], owned = [];
  const save = async (name, bytes) => { await writeFile(join(output, name), bytes, { flag: 'wx' }); artifacts.push({ name, bytes: bytes.length, sha256: sha(bytes) }); };
  await save('inputs.bin', prepared.bytes); await save('frame.bin', frameBytes); await save('stage.json', Buffer.from(JSON.stringify(stage) + '\n'));
  if (radialMode) await save('radial-frame.bin', radialFrame);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required');
    const adapterInfo = Object.fromEntries(['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter'].map(k => [k, adapter.info[k]]));
    const device = await adapter.requestDevice({ requiredLimits: requiredLimits(stage, adapter.limits) });
    let destroying = false, analysis = null, pipelineMs = null, changedPositionRecords = 0, changedFrameRecords = 0;
    const lost = device.lost.then(info => { if (!(destroying && info.reason === 'destroyed')) errors.push(info.message); });
    const uncaptured = e => errors.push(e.error?.message || String(e));
    device.addEventListener('uncapturederror', uncaptured); device.pushErrorScope('validation');
    const buffer = (size, usage, bytes) => { const b = device.createBuffer({ size, usage }); owned.push(b); if (bytes) device.queue.writeBuffer(b, 0, bytes); return b; };
    try {
      const layout = device.createBindGroupLayout(stage.bindGroups[0]), module = device.createShaderModule({ code: stage.code });
      const info = await module.getCompilationInfo(); check(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
      const start = performance.now();
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: stage.entryPoint } });
      pipelineMs = performance.now() - start;
      const run = async (name, bytes, omitted = false, frameData = frameBytes, radialData = radialFrame) => {
        const size = (prepared.count + 4) * stage.manifest.outputStride;
        const input = buffer(bytes.length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, bytes);
        const result = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, coreGridPoison(size));
        const readback = buffer(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const uniform = buffer(frameData.length, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, frameData);
        const radialUniform = radialMode ? buffer(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, radialData) : null;
        const encoder = device.createCommandEncoder();
        if (!omitted) {
          const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
          pass.setBindGroup(0, device.createBindGroup({ layout, entries: [
            { binding: 0, resource: { buffer: input } }, { binding: 1, resource: { buffer: result } }, { binding: 2, resource: { buffer: uniform } },
            ...(radialMode ? [{ binding: 3, resource: { buffer: radialUniform } }] : []),
          ] })); pass.dispatchWorkgroups(Math.ceil(prepared.count / 64)); pass.end();
        }
        encoder.copyBufferToBuffer(result, 0, readback, 0, size); device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
        await readback.mapAsync(GPUMapMode.READ); const out = Buffer.from(new Uint8Array(readback.getMappedRange())); readback.unmap(); await save(name + '.bin', out);
        rawOutputs.set(name, out);
        return radialMode ? compactReliefWorldPrefix(out, prepared.count) : out;
      };
      const normal = await run('normal', prepared.bytes), repeat = await run('repeat', prepared.bytes);
      check(normal.equals(repeat), 'Repeated domain output differs');
      if (radialMode) {
        check(rawOutputs.get('normal').equals(rawOutputs.get('repeat')), 'Repeated radial output differs');
        radialAnalysis = analyzeReliefRadialReadback(prepared, rawOutputs.get('normal'), normal80B, changed80B, observedCases);
        check(radialAnalysis.supported > 0 && radialAnalysis.checked > 0 && radialAnalysis.escapes === 0, 'Radial containment/support failed');
      }
      analysis = analyzeReliefWorldDomainReadback(prepared, normal, normal80B, changed80B, observedCases);
      check(analysis.positionEscapes === 0 && analysis.coordinateEscapes === 0 && analysis.coordinateSupported > 0
        && analysis.coreAdmittedIntervals > 0, 'World-domain containment/support failed');
      const first = new Map();
      prepared.rows.forEach((row, i) => {
        if (row.kind === 'invalid') return;
        const key = row.queryIndex + '/' + row.kind + '/' + row.leafIndex + '/' + (row.control ?? '');
        if (row.group === 'normal') first.set(key, i);
        else {
          const a = first.get(key);
          if (normal.readFloatLE(a * 48 + 12) === 1 && normal.readFloatLE(i * 48 + 12) === 1) {
            check(normal.readFloatLE(a * 48 + 4) !== normal.readFloatLE(i * 48 + 4)
              && normal.readFloatLE(a * 48 + 20) !== normal.readFloatLE(i * 48 + 20), 'Changed world origin ignored'); changedPositionRecords++;
          }
        }
      });
      check(changedPositionRecords > 0, 'No changed-world records consumed');
      const changedFrame = Buffer.from(frameBytes); changedFrame.writeFloatLE(Math.fround(frame[16] + 64), 64);
      await save('changed-frame.bin', changedFrame);
      const frameOutput = await run('frame-output', prepared.bytes, false, changedFrame);
      if (radialMode) {
        const raw = rawOutputs.get('frame-output'), before = rawOutputs.get('normal');
        for (let i = 0; i < prepared.count; i++) check(raw.subarray(i * 64 + 48, i * 64 + 64).equals(before.subarray(i * 64 + 48, i * 64 + 64)), 'Projection frame changed radial result');
        const changedHeight = Buffer.from(radialFrame); changedHeight.writeFloatLE(Math.fround(radialFrame.readFloatLE(12) + 128), 12);
        await save('changed-radial-frame.bin', changedHeight);
        const prefix = await run('height-output', prepared.bytes, false, frameBytes, changedHeight);
        check(prefix.equals(normal), 'Height frame changed projection/position');
        const height = rawOutputs.get('height-output');
        for (let i = 0; i < prepared.count; i++) if (before.readFloatLE(i * 64 + 56) === 1) {
          check(height.readFloatLE(i * 64 + 56) === 1 && height.readFloatLE(i * 64 + 48) !== before.readFloatLE(i * 64 + 48)
            && height.readFloatLE(i * 64 + 52) !== before.readFloatLE(i * 64 + 52), 'Height uniform ignored');
          radialFrameChanged++;
        }
        const mismatch = Buffer.from(radialFrame); mismatch.writeFloatLE(radialFrame.readFloatLE(28) + 1, 28);
        await save('mismatched-radial-frame.bin', mismatch);
        check((await run('mismatch-output', prepared.bytes, false, frameBytes, mismatch)).equals(normal), 'Radius mismatch poisoned projection');
        const bad = rawOutputs.get('mismatch-output');
        for (let i = 0; i < prepared.count; i++) check(bad.subarray(i * 64 + 48, i * 64 + 64).every(v => v === 0), 'Mismatched radius accepted');
      }
      check(frameOutput.subarray(prepared.count * 48).equals(coreGridPoison(192)), 'Frame-control tail failed');
      for (let i = 0; i < prepared.count; i++) {
        check(Array.from({ length: 12 }, (_, k) => frameOutput.readFloatLE(i * 48 + k * 4)).every(Number.isFinite), 'Nonfinite frame-control output');
        check(frameOutput.subarray(i * 48, i * 48 + 32).equals(normal.subarray(i * 48, i * 48 + 32)), 'Grid-origin frame change affected world box/flags');
        if (normal.readFloatLE(i * 48 + 28) === 1) {
          check(frameOutput.readFloatLE(i * 48 + 32) !== normal.readFloatLE(i * 48 + 32)
            && frameOutput.readFloatLE(i * 48 + 36) !== normal.readFloatLE(i * 48 + 36)
            && frameOutput.subarray(i * 48 + 40, i * 48 + 48).equals(normal.subarray(i * 48 + 40, i * 48 + 48)), 'Frame uniform ignored or wrong lanes changed');
          for (const lane of [32, 36]) {
            const before = normal.readFloatLE(i * 48 + lane), after = frameOutput.readFloatLE(i * 48 + lane);
            // Two rounded endpoint additions and outward steps, not a geometry margin.
            const budget = 16 * 2 ** -23 * Math.max(1, Math.abs(before), Math.abs(before + 64));
            check(Math.abs(after - (before + 64)) <= budget, 'Frame grid-origin shift exceeds rounding budget');
          }
          changedFrameRecords++;
        } else check(frameOutput.subarray(i * 48 + 32, i * 48 + 48).equals(normal.subarray(i * 48 + 32, i * 48 + 48)), 'Unresolved frame-control sentinel changed');
      }
      check(changedFrameRecords === analysis.coordinateSupported, 'Frame mutation did not consume all supported projections');
      const zeroInputs = Buffer.from(prepared.bytes);
      for (let i = 0; i < prepared.count; i++) zeroInputs.fill(0, i * 32 + 16, i * 32 + 28);
      await save('zero-inputs.bin', zeroInputs);
      const zero = await run('zero', zeroInputs), omitted = await run('omitted', prepared.bytes, true);
      check(zero.subarray(0, prepared.count * 48).every(v => v === 0)
        && zero.subarray(prepared.count * 48).equals(coreGridPoison(192)), 'Zero-direction fallback/tail failed');
      analyzeReliefWorldDomainReadback(prepared, omitted, normal80B, changed80B, observedCases, { omitted: true });
      if (radialMode) {
        check(rawOutputs.get('zero').subarray(0, prepared.count * 64).every(v => v === 0), 'Radial zero fallback failed');
        check(rawOutputs.get('omitted').equals(coreGridPoison((prepared.count + 4) * 64)), 'Radial omitted dispatch changed poison');
      }
    } catch (error) { errors.push(String(error)); }
    finally {
      const cleanup = await cleanupReliefCoreGridDevice({ device, owned, lost, uncaptured, beginDestroy: () => { destroying = true; } });
      errors.push(...cleanup.errors); cleanupErrors.push(...cleanup.cleanupErrors);
    }
    const report = { ok: errors.length === 0 && cleanupErrors.length === 0, errors, cleanupErrors, analysis, changedPositionRecords, changedFrameRecords,
      radialAnalysis, radialFrameChanged, radialMode, pipelineMs, adapterInfo, artifacts, pins, timestamps: false, canRejectRay: false, performanceAccepted: false,
      scope: radialMode
        ? 'Actual GPU world position/projection/correlated-radial envelopes; no complete field, skipping, root/image/FPS or ordinary acceptance'
        : 'Actual world interval position/projection envelopes only; no radial/field clearance, skipping, root/image/FPS or ordinary acceptance' };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ ok: report.ok, errors, cleanupErrors, analysis: analysis && { ...analysis, rows: undefined }, changedPositionRecords, pipelineMs })); return report;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then(r => { if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e); process.exitCode = 1; });
