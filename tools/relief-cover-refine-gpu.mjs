import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {reliefFieldGpuFixture} from './relief-field-gpu-probe.mjs';
import {reliefSplitSources, reliefSplitEntries} from './relief-split-source.mjs';
import {checkReliefSplit, checkReliefSplitChannels} from './relief-split-check.mjs';
import {decodeReliefSplitTimestamps} from './relief-split-profile.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {compactIntervalEnclose} from './compact-interval-enclose.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function needsRefinement(bytes, at) {
  const policy = bytes.readUInt32LE(at + 64), lo = bytes.readFloatLE(at), hi = bytes.readFloatLE(at + 4);
  return !([1, 2].includes(policy) && Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi && (lo > 0 || hi < 0));
}
export function checkCoverRefinement(coarse, merged, coarseReference, exactReference) {
  const first = checkReliefSplit(coarse, coarseReference);
  assert.ok(Buffer.isBuffer(exactReference));
  assert.equal(exactReference.length, first.contexts * 240, 'Exact reference context count mismatch');
  checkReliefSplitChannels(coarse);
  checkReliefSplitChannels(merged);
  assert.equal(merged.length, coarse.length);
  let refined = 0, skipped = 0, positive = 0, negative = 0, straddling = 0, unknown = 0;
  for (let row = 0; row < coarse.length / 96; row++) {
    const at = row * 96, reference = row * 240;
    if (needsRefinement(coarse, at)) {
      assert.ok(merged.subarray(at, at + 80).equals(exactReference.subarray(reference, reference + 80)), 'Exact refinement row ' + row);
      refined++;
    } else {assert.ok(merged.subarray(at, at + 96).equals(coarse.subarray(at, at + 96)), 'Skipped row must remain untouched'); skipped++;}
    if (merged.readUInt32LE(at + 64) === 0) unknown++;
    else if (merged.readFloatLE(at) > 0) positive++;
    else if (merged.readFloatLE(at + 4) < 0) negative++;
    else straddling++;
  }
  return {first, refined, skipped, positive, negative, straddling, unknown};
}
async function run(dawn, out) {
  await mkdir(out);
  const save = (name, value) => writeFile(join(out, name), typeof value === 'string' || ArrayBuffer.isView(value) ? value : JSON.stringify(value, null, 2), {flag: 'wx'});
  const load = name => loadRocketEvidence(new URL('../docs/evidence/' + name + '/', import.meta.url), []);
  const original = load('relief-field-gpu-20261112'), cover = load('relief-field-cover-20261112'), parent = load('atmosphere-query-samples-complete-20261111');
  const ref = name => original.blob(original.archive.cases.field.files['probe/' + name]);
  const source = name => parent.blob(parent.archive.cases.attribution.files['probe/' + name]);
  const field = source('global-relief.bin'), uniform = ref('uniform.bin'), reference = ref('actual.bin');
  const coarseReference = cover.blob(cover.archive.cases.field.files['probe/actual.bin']);
  const fixture = reliefFieldGpuFixture(field, JSON.parse(ref('contexts.json')));
  const canonical = source('budget-candidate-atmosphere.wgsl').toString(), selector = await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8');
  const families = {cover: reliefSplitSources(canonical, selector, {envelopeCover: true}), exact: reliefSplitSources(canonical, selector, {refineCover: true})};
  const compactEnclose = process.env.AIR_RELIEF_COMPACT_ENCLOSE === '1';
  const paired = process.env.AIR_RELIEF_COMPACT_PAIR === '1';
  assert.ok(!paired || compactEnclose, 'Paired comparison requires compact candidate');
  const baseline = paired ? {baselineCover: {...families.cover}, baselineExact: {...families.exact}} : {};
  if (compactEnclose) for (const stages of Object.values(families)) for (const key of Object.keys(stages)) stages[key] = compactIntervalEnclose(stages[key]);
  Object.assign(families, baseline);
  const selected = fixture.rows.findIndex((_, i) => needsRefinement(coarseReference, i * 240) && coarseReference.readUInt32LE(i * 240 + 64) > 0);
  const skipped = fixture.rows.findIndex((_, i) => !needsRefinement(coarseReference, i * 240));
  assert.ok(selected >= 0 && skipped >= 0 && selected !== skipped);
  const poisonCode = `@group(0) @binding(0) var<storage,read_write> work:array<u32>;
@compute @workgroup_size(1) fn poison(){work[${selected * 24}u]=bitcast<u32>(777.0);work[${selected * 24 + 1}u]=bitcast<u32>(888.0);work[${skipped * 24}u]=bitcast<u32>(777.0);work[${skipped * 24 + 1}u]=bitcast<u32>(888.0);}`;
  const report = {passed: false, compactEnclose, paired, errors: [], pipelines: {}, samples: [], resourcesDestroyed: 0,
    inputs: {field: sha(field), uniform: sha(uniform), cases: sha(fixture.input), hierarchy: sha(fixture.packet), coarseReference: sha(coarseReference), exactReference: sha(reference)},
    scope: 'OFF cover/exact field component; ten ordered passes plus immutable GPU snapshot copy. No continuous-ray, canonical-graph, RHI, FPS or startup acceptance.'};
  for (const [family, stages] of Object.entries(families)) for (const [key, code] of Object.entries(stages)) await save(family + '-' + key + '.wgsl', code);
  await save('poison.wgsl', poisonCode); await save('input.bin', fixture.input);
  const snapshots = {};
  for (const name of ['tools/relief-cover-refine-gpu.mjs', 'tools/compact-interval-enclose.mjs', 'tools/relief-split-source.mjs', 'shaders/webgpu/relief-query-stages.mjs', 'shaders/webgpu/height-envelope-cover.mjs', 'tools/relief-field-gpu-probe.mjs']) snapshots[name] = (await readFile(new URL('../' + name, import.meta.url))).toString();
  await save('sources.json', snapshots);
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({powerPreference: 'high-performance'}); assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    report.adapter = Object.fromEntries(['vendor', 'device', 'description'].map(key => [key, adapter.info[key]]));
    const device = await adapter.requestDevice({requiredFeatures: ['timestamp-query']}), resources = [], own = value => (resources.push(value), value);
    let closing = false, scoped = true;
    const lost = device.lost.then(info => {if (!closing) report.errors.push(info.message);}); device.addEventListener('uncapturederror', event => report.errors.push(event.error.message));
    device.pushErrorScope('validation');
    try {
      const entry = (binding, type, minBindingSize) => ({binding, visibility: GPUShaderStage.COMPUTE, buffer: {type, minBindingSize}});
      const b0 = device.createBindGroupLayout({entries: [entry(0, 'uniform', 496), entry(18, 'read-only-storage', 64)]});
      const b1 = device.createBindGroupLayout({entries: [entry(0, 'read-only-storage', 64), entry(1, 'read-only-storage', 96), entry(2, 'storage', 96), entry(3, 'uniform', 16), entry(4, 'read-only-storage', 96)]});
      const layout = device.createPipelineLayout({bindGroupLayouts: [b0, b1]}), pipelines = {};
      for (const [family, stages] of Object.entries(families)) for (const [key, code] of Object.entries(stages)) {
        const begin = performance.now(), module = device.createShaderModule({code}), diagnostics = (await module.getCompilationInfo()).messages.map(m => ({type: m.type, message: m.message}));
        await save(family + '-' + key + '-diagnostics.json', diagnostics); assert.ok(!diagnostics.some(m => m.type === 'error'));
        pipelines[family + '-' + key] = await device.createComputePipelineAsync({layout, compute: {module, entryPoint: reliefSplitEntries[key]}});
        report.pipelines[family + '-' + key] = {prepareMs: performance.now() - begin, sourceBytes: Buffer.byteLength(code)};
      }
      const poisonPipeline = await device.createComputePipelineAsync({layout: 'auto', compute: {module: device.createShaderModule({code: poisonCode}), entryPoint: 'poison'}});
      const upload = (bytes, usage = GPUBufferUsage.STORAGE) => {const buffer = own(device.createBuffer({size: bytes.byteLength, usage: usage | GPUBufferUsage.COPY_DST})); device.queue.writeBuffer(buffer, 0, bytes); return buffer;};
      const u = upload(uniform, GPUBufferUsage.UNIFORM), f = upload(field), h = upload(fixture.packet), cases = upload(fixture.input), size = fixture.rows.length * 96;
      assert.ok(Math.max(field.length, fixture.packet.length, size) <= device.limits.maxStorageBufferBindingSize);
      const work = own(device.createBuffer({size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST}));
      const snapshot = own(device.createBuffer({size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST}));
      device.queue.writeBuffer(work, 0, new Uint32Array(size / 4).fill(0x7fc00000));
      const roles = [0, 1].map(role => upload(new Uint32Array([role, 0, 0, 0]), GPUBufferUsage.UNIFORM));
      const readbacks = [0, 1].map(() => own(device.createBuffer({size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ})));
      const queries = own(device.createQuerySet({type: 'timestamp', count: 20})), timing = own(device.createBuffer({size: 160, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC})), timingRead = own(device.createBuffer({size: 160, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST}));
      const group = (schema, buffers) => device.createBindGroup({layout: schema, entries: buffers.map(([binding, buffer]) => ({binding, resource: {buffer}}))});
      const g0 = group(b0, [[0, u], [18, f]]), groups = roles.map(role => group(b1, [[0, h], [1, cases], [2, work], [3, role], [4, snapshot]]));
      const poisonGroup = group(poisonPipeline.getBindGroupLayout(0), [[0, work]]), stages = [['radial', 0], ['point', 0], ['parent', 0], ['point', 1], ['compose', 0]];
      const mapped = async buffer => {await buffer.mapAsync(GPUMapMode.READ); try {return Buffer.from(buffer.getMappedRange().slice(0));} finally {buffer.unmap();}};
      async function dispatch(poison = false, baselineMode = false) {
        const encoder = device.createCommandEncoder(); let index = 0;
        for (const family of ['cover', 'exact']) {
          if (family === 'exact') {
            encoder.copyBufferToBuffer(work, 0, snapshot, 0, size);
            if (poison) {const pass = encoder.beginComputePass(); pass.setPipeline(poisonPipeline); pass.setBindGroup(0, poisonGroup); pass.dispatchWorkgroups(1); pass.end();}
          }
          for (const [key, role] of stages) {
            const pass = encoder.beginComputePass(poison ? {} : {timestampWrites: {querySet: queries, beginningOfPassWriteIndex: index * 2, endOfPassWriteIndex: index * 2 + 1}});
            const pipelineFamily = baselineMode ? family === 'cover' ? 'baselineCover' : 'baselineExact' : family;
            pass.setPipeline(pipelines[pipelineFamily + '-' + key]); pass.setBindGroup(0, g0); pass.setBindGroup(1, groups[role]); pass.dispatchWorkgroups(Math.ceil(fixture.rows.length / 64)); pass.end(); index++;
          }
        }
        encoder.copyBufferToBuffer(snapshot, 0, readbacks[0], 0, size); encoder.copyBufferToBuffer(work, 0, readbacks[1], 0, size);
        if (!poison) {encoder.resolveQuerySet(queries, 0, 20, timing, 0); encoder.copyBufferToBuffer(timing, 0, timingRead, 0, 160);}
        device.queue.submit([encoder.finish()]);
        const [coarse, merged] = await Promise.all(readbacks.map(mapped));
        return {coarse, merged, timestamps: poison ? null : await mapped(timingRead)};
      }
      let previousEnd = 0n;
      const order = paired ? Array.from({length: 6}, (_, pair) => pair % 2 === 0 ? [true, false] : [false, true]).flat() : Array(5).fill(false);
      for (let batch = 0; batch < order.length; batch++) {
        const baselineMode = order[batch];
        const output = await dispatch(false, baselineMode); await save('coarse-' + batch + '.bin', output.coarse); await save('merged-' + batch + '.bin', output.merged); await save('timestamps-' + batch + '.bin', output.timestamps);
        const t = Array.from({length: 20}, (_, i) => output.timestamps.readBigUInt64LE(i * 8)); assert.ok(t[0] > previousEnd); for (let i = 1; i < t.length; i++) assert.ok(t[i] >= t[i - 1]); previousEnd = t[19];
        report.samples.push({batch, ...(paired ? {baselineMode, pair: Math.floor(batch / 2)} : {}), checked: checkCoverRefinement(output.coarse, output.merged, coarseReference, reference), gpuMs: {cover: decodeReliefSplitTimestamps(output.timestamps.subarray(0, 80)), exact: decodeReliefSplitTimestamps(output.timestamps.subarray(80)), snapshotGap: Number(t[10] - t[9]) / 1e6, total: Number(t[19] - t[0]) / 1e6}});
      }
      const control = await dispatch(true); await save('poisoned-merged.bin', control.merged); await save('poisoned-coarse.bin', control.coarse);
      assert.ok(control.merged.subarray(selected * 96, selected * 96 + 80).equals(reference.subarray(selected * 240, selected * 240 + 80)));
      assert.deepEqual([0, 4].map(offset => control.merged.readFloatLE(skipped * 96 + offset)), [777, 888]);
      report.poisonControl = {selected, skipped, selectedRestored: true, skippedUnchanged: true, scope: 'Deliberately corrupted control output; never accepted as scene data'};
      const validation = await device.popErrorScope(); scoped = false; assert.equal(validation, null); assert.deepEqual(report.errors, []); report.passed = true;
    } finally {
      if (scoped) report.validationError = (await device.popErrorScope())?.message ?? null;
      for (const resource of resources.reverse()) resource.destroy(); report.resourcesDestroyed = resources.length; closing = true; device.destroy(); await lost; await save('report.json', report);
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dawn, out, child] = process.argv.slice(2); assert.ok(dawn && out);
  if (child === 'child') await run(resolve(dawn), resolve(out));
  else {await mkdir(resolve(out)); const logs = {stdout: [], stderr: []}; const owner = await runOwnedProcess(process.execPath, [fileURLToPath(import.meta.url), resolve(dawn), join(resolve(out), 'probe'), 'child'], {deadlineMs: 180000, onOutput: (key, bytes) => logs[key].push(bytes)}); for (const [key, bytes] of Object.entries(logs)) await writeFile(join(out, key + '.log'), Buffer.concat(bytes)); await writeFile(join(out, 'owner.json'), JSON.stringify(owner, null, 2)); console.log(JSON.stringify(owner)); if (!owner.passed) process.exitCode = 1;}
}
