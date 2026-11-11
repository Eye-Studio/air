import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('specular');
const api = h.window.EngineSpecularShadowBatchBuilder;
const oldApi = h.window.EngineSpecularShadowQueryBuilder;
const build = options => h.manifest.buildSpecularTransportWGSL(h.ray,
  { maxSpheres: 32, primaryWater: false, ...options });
const base = build(), input = oldApi.createSpecularShadowQueryTransport(base, { activeEmitters: true });
const snapshot = JSON.stringify(input), ordinary = JSON.stringify(base);
const batch = api.createSpecularShadowBatchTransport(input), files = batch.files;
const fn = (code, name) => h.builder.functionRange(code, name).text;
const copy = value => JSON.parse(JSON.stringify(value));
const validator = process.env.AIR_WGSL_VALIDATOR;

test('actual lexical ray loader autoloads a pure, explicitly default-off transform', () => {
  assert.ok(api);
  assert.deepEqual(Object.keys(api), ['createSpecularShadowBatchTransport', 'getStageCatalog', 'executionStages', 'getResourceContract']);
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(JSON.stringify(build()), ordinary);
  assert.equal(batch.manifest.diagnosticOnly, true);
  assert.equal(batch.manifest.defaultEnabled, false);
  assert.equal(batch.manifest.shadowQueries.defaultEnabled, false);
  assert.equal(batch.manifest.shadowQueries.activeEmitters, true);
  assert.equal(batch.manifest.shadowQueries.directLanes, true);
  assert.equal(batch.manifest.shadowQueries.counter, undefined);
  assert.equal(batch.manifest.shadowQueries.maskEncoding, undefined);
  assert.equal(base.manifest.bytesPerPixel, 384);
});

test('canonical 384B records use an immutable external 45-f32 resource contract', () => {
  const m = batch.manifest, layout = m.layouts.SpecularCompactPixel;
  const contract = api.getResourceContract();
  assert.equal(api.getResourceContract(), contract);
  assert.ok(Object.isFrozen(contract));
  assert.ok(Object.isFrozen(contract.stages));
  assert.ok(Object.isFrozen(contract.excludedSceneBindings));
  assert.throws(() => contract.excludedSceneBindings.push(18), { name: 'TypeError' });
  assert.deepEqual(copy(contract), { storage: 'external-f32', recordStride: 384,
    flagLanesPerRecord: 45, flagStride: 180, group: 2, binding: 2,
    excludedSceneBindings: [17], queryScheduling: 'receiver-loop',
    stages: ['specularShadowQuery', 'specularLighting'], defaultEnabled: false });
  assert.deepEqual(copy(m.resourceContract), copy(contract));
  assert.equal(m.storageMarker, 'external-f32-v3/384+180/receiver-loop');
  assert.equal(m.shadowQueries.storage, 'external-f32');
  assert.equal(m.bytesPerPixel, 384);
  assert.equal(layout.stride, 384);
  assert.equal(layout.alignment, 16);
  assert.deepEqual(copy(layout), copy(base.manifest.layouts.SpecularCompactPixel));
  for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf']) {
    assert.deepEqual(copy(m.layouts[name]), copy(input.manifest.layouts[name]));
  }
  for (const [file, code] of Object.entries(files)) {
    assert.doesNotMatch(code, /queryLanes|blockedMasks|@group\([3-9]\)/);
    if (file === 'specular-shadow-query.wgsl' || file === 'specular-lighting.wgsl') {
      const access = file === 'specular-shadow-query.wgsl' ? 'read_write' : 'read';
      assert.ok(code.includes(`@group(2) @binding(2) var<storage, ${access}> specularShadowFlags: array<f32>;`));
      assert.equal((code.match(/@group\(2\) @binding\(2\)/g) || []).length, 1);
      assert.doesNotMatch(code, /\bwaterSurface\b|@group\(0\) @binding\(17\)/);
    } else {
      assert.doesNotMatch(code, /specularShadowFlags|@group\(2\) @binding\(2\)/);
    }
  }
  for (const row of m.memoryExamples) {
    assert.equal(row.bytes, row.width * row.height * 384);
    assert.equal(row.MiB, row.bytes / 1048576);
  }
});

test('six unique/executed stages have one receiver query with Z1 with or without lines', () => {
  for (const lineLighting of [true, false]) {
    const q = oldApi.createSpecularShadowQueryTransport(build({ lineLighting }));
    const b = api.createSpecularShadowBatchTransport(q), emitters = lineLighting ? 9 : 1;
    const stages = api.executionStages(b);
    assert.equal(stages.length, 6);
    assert.equal(b.manifest.shadowQueries.emitters, emitters);
    assert.deepEqual(copy(stages), copy(api.getStageCatalog(emitters)));
    assert.deepEqual(copy(b.manifest.executionStageIds), copy(stages.map(s => s.id)));
    assert.deepEqual(Object.keys(b.files), copy(stages.map(s => s.file)));
    assert.equal(stages.find(s => s.id === 'specularShadowQuery').workgroupsZ, 1);
    assert.equal(b.manifest.layouts.SpecularCompactPixel.stride, 384);
    assert.doesNotMatch(JSON.stringify(b), /shadow-reduce|shadowReduce|specularShadowReduce/);
    assert.equal(b.manifest.binding.shadowReduce, undefined);
    const main = fn(b.files['specular-shadow-query.wgsl'], 'specularMain');
    assert.ok(main.includes('if (gid.z >= 1u) { return; }'));
    assert.match(main, /for \(var emitter = 0u; emitter < emitterCount; emitter\+\+\)/);
    assert.match(main, /for \(var sample = 0u; sample < sampleCount; sample\+\+\)/);
    assert.match(main, /specularQueryLane = sample;/);
    assert.equal((main.match(/let leaf =/g) || []).length, 1);
    assert.equal((main.match(/let pos =/g) || []).length, 1);
    assert.equal((main.match(/specularEvaluateQuery\(\);/g) || []).length, 1);
    assert.doesNotMatch(main, /cursor|\.pad/);
  }
  for (const mutate of [m => { m.executionStageIds.reverse(); }, m => { m.stageCatalog[2].workgroupsZ = 5; },
    m => { m.shadowQueries.activeEmitters = false; }, m => { delete m.shadowQueries.emitters; },
    m => { m.bytesPerPixel = 576; }, m => { m.shadowQueries.storage = 'inline'; },
    m => { m.storageMarker = 'inline576'; },
    m => { m.storageMarker = 'external-f32-v1/384+180'; },
    m => { delete m.resourceContract.excludedSceneBindings; },
    m => { m.resourceContract.excludedSceneBindings = []; },
    m => { m.resourceContract.excludedSceneBindings = [17, 18]; },
    m => { m.resourceContract.queryScheduling = 'z-lanes'; },
    m => { m.execution = 'old schedule'; },
    m => { m.shadowQueries.execution = 'old schedule'; },
    m => { m.resourceContract.binding = 1; }]) {
    const bad = copy(batch); mutate(bad.manifest);
    assert.throws(() => api.executionStages(bad));
  }
});

test('negative canonical eligibility precedes every lane write, including NaN controls', () => {
  const main = fn(files['specular-shadow-query.wgsl'], 'specularMain');
  const recordGuard = 'if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }';
  const leafGuard = 'if (leaf.hit.t < 0.0 || !(leaf.useShaded > 0.5) || leaf.hit.emission > 0.001 || u.flags0.y < 0.5) { return; }';
  const firstWrite = main.indexOf('specularShadowFlags[recordIndex * 45u + emitter * 5u + sample] =');
  assert.ok(main.includes(recordGuard));
  assert.ok(main.includes(leafGuard));
  for (const marker of ['arrayLength(&specularStageRecords)', 'emitter < emitterCount', recordGuard, leafGuard]) {
    assert.ok(main.indexOf(marker) >= 0 && main.indexOf(marker) < firstWrite, marker);
  }
  assert.equal((main.match(/specularShadowFlags\[/g) || []).length, 1);
  assert.match(main, /specularShadowFlags\[recordIndex \* 45u \+ emitter \* 5u \+ sample\] = specularQueryBlocked;/);
  assert.doesNotMatch(main, /\.pad =|\.leaf\.color =/);
  const expr = main.slice(main.indexOf(recordGuard), main.indexOf(recordGuard) + recordGuard.length)
    .match(/^if \((.*)\) \{ return; \}$/)[1]
    .replaceAll('specularStageRecords[recordIndex].isSpecular', 'specular')
    .replaceAll('specularStageRecords[recordIndex].base.applyReflection', 'reflection');
  const rejectRecord = new Function('specular', 'reflection', `return ${expr};`);
  const rejectLeaf = new Function('leaf', 'u', `return ${leafGuard.match(/^if \((.*)\) \{ return; \}$/)[1]};`);
  assert.equal(rejectRecord(NaN, NaN), false);
  assert.equal(rejectRecord(0, NaN), true);
  assert.equal(rejectLeaf({ hit: { t: NaN, emission: NaN }, useShaded: 1 }, { flags0: { y: NaN } }), false);
  assert.equal(rejectLeaf({ hit: { t: 1, emission: 0 }, useShaded: NaN }, { flags0: { y: 1 } }), true);
});

test('extracted receiver loops plan exact canonical sample bounds and leave unused flags untouched', () => {
  const modes = [-Infinity, 0, 0.4999, 0.5, 1.5, 1.5001, 2.4999, 2.5, 2.5001, 3, Infinity, NaN];
  const headlampCounts = [1, 1, 1, 4, 4, 4, 4, 1, 1, 1, 1, 1];
  const lineCounts = [1, 1, 1, 1, 1, 3, 3, 3, 5, 5, 5, 1];
  for (const lineLighting of [true, false]) {
    const graph = api.createSpecularShadowBatchTransport(oldApi.createSpecularShadowQueryTransport(build({ lineLighting })));
    const main = fn(graph.files['specular-shadow-query.wgsl'], 'specularMain');
    assert.doesNotMatch(main, /specularLineQueriesNeeded|mode > 2.5.*return/);
    const counts = main.slice(main.indexOf('  let mode ='), main.indexOf('  for (var emitter'));
    const countSamples = new Function('u', counts.replace(/(\d+)u\b/g, '$1') + '\nreturn [headlampSamples, lineSamples];');
    // Execute the generated loop/index expressions with the unchanged planner stubbed out.
    let loops = main.slice(main.indexOf('  for (var emitter'), main.lastIndexOf('}'));
    const plannerStart = loops.indexOf('  if (emitter == 0u)');
    const plannerEnd = loops.indexOf('      specularEvaluateQuery();');
    assert.ok(plannerStart >= 0 && plannerEnd > plannerStart);
    loops = loops.slice(0, plannerStart) + loops.slice(plannerEnd);
    const run = new Function('u', 'emitterCount', 'headlampSamples', 'lineSamples', 'recordIndex', 'specularShadowFlags', `
      let specularQueryLane, specularQueryActive, specularQuerySample, specularQueryBlocked;
      const select = (a, b, c) => c ? b : a;
      const specularEvaluateQuery = () => { specularQueryBlocked = 1; };
      ${loops.replace(/(\d+)u\b/g, '$1')}
    `);
    for (const [i, mode] of modes.entries()) {
      const u = { flags0: { z: mode }, playerLightPosIntensity: { w: 1 } };
      assert.deepEqual(countSamples(u), [headlampCounts[i], lineCounts[i]], String(mode));
      for (const intensity of [0, 0.001, 0.001001, 1, NaN]) for (const emitterCount of (lineLighting ? [0, 1, 2, 9] : [0, 1])) {
        u.playerLightPosIntensity.w = intensity;
        for (const record of [0, 1, 3]) {
          const flags = Array(180).fill(NaN), written = [];
          const target = new Proxy(flags, { set(array, key, value) {
            const index = Number(key);
            assert.ok(Number.isInteger(index) && index >= record * 45 && index < (record + 1) * 45);
            assert.ok(!written.includes(index), 'no duplicate writes');
            written.push(index); array[index] = value; return true;
          } });
          run(u, emitterCount, ...countSamples(u), record, target);
          const expected = [];
          for (let emitter = 0; emitter < emitterCount; emitter++) {
            if (emitter === 0 && intensity <= 0.001) continue;
            for (let sample = 0; sample < (emitter === 0 ? headlampCounts[i] : lineCounts[i]); sample++) {
              expected.push(record * 45 + emitter * 5 + sample);
            }
          }
          assert.deepEqual(written, expected);
          for (let index = 0; index < flags.length; index++) {
            assert.ok(expected.includes(index) ? flags[index] === 1 : Number.isNaN(flags[index]));
          }
        }
      }
    }
  }
});

test('geometry, phase, samples and leaf/local arithmetic remain byte-identical to V3', () => {
  const q = files['specular-shadow-query.wgsl'], oldQ = input.files['specular-shadow-query.wgsl'];
  for (const name of ['specularQueryRay', 'specularEvaluateQuery', 'headlampShadow', 'headlampShadowBlocked',
    'shadowRayOrigin', 'headlampSpotFactor', 'lineLightIrradiance', 'lineLightSampleVisibility',
    'characterBlocksLineLight', 'characterShadowBlocked', 'intersectGravityBody', 'specularShadowEmitterCount',
    'specularLineQueriesNeeded']) assert.equal(fn(q, name), fn(oldQ, name), name);
  const local = files['specular-lighting.wgsl'], oldLocal = input.files['specular-lighting.wgsl'];
  for (const name of ['specularLightLeaf', 'shadeLocalInternal', 'headlampShadow', 'headlampShadowBlocked',
    'lineLightIrradiance', 'shadeLineLights', 'lineLightSampleVisibility', 'characterBlocksLineLight',
    'specularShadowEmitterCount', 'specularLineQueriesNeeded']) assert.equal(fn(local, name), fn(oldLocal, name), name);
  for (const name of ['headlampShadowBlocked', 'lineLightSampleVisibility', 'characterBlocksLineLight']) {
    assert.match(fn(local, name), /specularCachedSample \+= 1u;/);
  }
  const line = fn(local, 'shadeLineLights');
  assert.match(line, /specularCachedEmitter = u32\(i\) \+ 1u;\s*specularCachedSample = 0u;/);
  assert.match(fn(q, 'specularMain'), /let light = lineLights\[emitter - 1u\];/);
  assert.equal(fn(local, 'specularMain'), fn(oldLocal, 'specularMain')
    .replace('  if (specularStageRecords[recordIndex].pad != f32(specularShadowEmitterCount())) { return; }\n', ''));
  assert.doesNotMatch(local, /\.pad !=|let cursor|blockedMasks/);
});

test('analytic absent-character bypass precedes direct reads; sample slots are emitter-prefixed', () => {
  const cached = fn(files['specular-lighting.wgsl'], 'specularCachedBlocked');
  assert.ok(cached.indexOf('!specularLineQueriesNeeded()') < cached.indexOf('specularShadowFlags['));
  assert.match(cached, /specularShadowFlags\[specularCachedRecord \* 45u \+ specularCachedEmitter \* 5u \+ sample\] > 0.5/);
  const body = cached.slice(cached.indexOf('{') + 1, -1).replace(/(\d+)u\b/g, '$1');
  const evaluate = new Function('sample', 'specularCachedEmitter', 'specularLineQueriesNeeded',
    'specularShadowFlags', 'specularCachedRecord', body);
  const unreadable = new Proxy([], { get() { throw Error('stale read'); } });
  assert.equal(evaluate(4, 8, () => false, unreadable, 0), false);
  assert.throws(() => evaluate(0, 0, () => false, unreadable, 0), /stale read/);
  assert.throws(() => evaluate(0, 1, () => true, unreadable, 0), /stale read/);
  for (let selected = 0; selected < 45; selected++) {
    const lanes = Array(45).fill(0); lanes[selected] = 1;
    for (let slot = 0; slot < 45; slot++) {
      for (const record of [0, 1, 3]) {
        const flags = Array(180).fill(NaN);
        flags.splice(record * 45, 45, ...lanes);
        assert.equal(evaluate(slot % 5, Math.floor(slot / 5), () => true, flags, record), slot === selected);
      }
    }
  }
  const absent = new Proxy(Array(45).fill(NaN), { get(target, key) {
    if (Number(key) >= 5) throw Error('unwritten line read');
    return target[key];
  } });
  for (const needed of [false, true, false]) {
    assert.equal(evaluate(0, 1, () => needed, Array(45).fill(1), 0), needed);
  }
  assert.equal(evaluate(0, 1, () => false, absent, 0), false);
});

test('Prepare/Expand/Solar/Compose are byte-equal to the original canonical compact graph', () => {
  for (const worldGeometry of [false, true]) for (const lineLighting of [true, false]) {
    const canonical = build({ worldGeometry, globalRelief: worldGeometry, lineLighting });
    const candidate = api.createSpecularShadowBatchTransport(
      oldApi.createSpecularShadowQueryTransport(canonical, { activeEmitters: true }));
    for (const file of ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-solar-lighting.wgsl', 'specular-compose.wgsl']) {
      assert.equal(candidate.files[file], canonical.files[file], file);
    }
    for (const file of ['specular-shadow-query.wgsl', 'specular-lighting.wgsl']) {
      assert.doesNotMatch(candidate.files[file], /\bwaterSurface\b|@group\(0\) @binding\(17\)/);
    }
  }
  const prep = fn(files['specular-prepare.wgsl'], 'specularMain');
  assert.match(prep, /\.pad = continuation.pad;/);
  assert.doesNotMatch(prep, /queryLanes|blockedMasks/);
});

test('water exclusion rejects residual uses in reachable and unused functions in either stage', () => {
  for (const file of ['specular-shadow-query.wgsl', 'specular-lighting.wgsl']) {
    for (const reachable of [false, true]) {
      const bad = copy(input);
      bad.files[file] += '\nfn waterProbe() -> f32 { return waterSurface[0u]; }\n';
      if (reachable) {
        const main = fn(bad.files[file], 'specularMain');
        bad.files[file] = bad.files[file].replace(main, main.replace(/}$/, '  let waterProbeValue = waterProbe();\n}'));
      }
      assert.throws(() => api.createSpecularShadowBatchTransport(bad), /waterSurface use drift/);
    }
  }
});

test('water exclusion rejects declaration drift, missing declarations and duplicates', () => {
  const declaration = '@group(0) @binding(17) var<storage, read> waterSurface: array<f32>;';
  for (const file of ['specular-shadow-query.wgsl', 'specular-lighting.wgsl']) {
    for (const replacement of ['', declaration + '\n' + declaration,
      declaration.replace('binding(17)', 'binding(18)'),
      declaration.replace('storage, read', 'storage, read_write'),
      declaration.replace('array<f32>', 'array<u32>'),
      declaration.replace('waterSurface:', 'waterSurface :')]) {
      const bad = copy(input);
      assert.ok(bad.files[file].includes(declaration));
      bad.files[file] = bad.files[file].replace(declaration, replacement);
      assert.throws(() => api.createSpecularShadowBatchTransport(bad), /source drift/);
    }
  }
});

test('malformed inputs, water, repeated transform, static emitters and all options fail closed', () => {
  for (const bad of [undefined, {}, base, batch, build({ primaryWater: true }),
    oldApi.createSpecularShadowQueryTransport(base, { activeEmitters: false })]) {
    assert.throws(() => api.createSpecularShadowBatchTransport(bad));
  }
  for (const options of [null, 1, true, [], 'x', { activeEmitters: true }, { defaultEnabled: true }]) {
    assert.throws(() => api.createSpecularShadowBatchTransport(input, options), /options/);
  }
  for (const mutate of [m => { m.bytesPerPixel = 576; }, m => { m.shadowQueries.counter = 'other'; },
    m => { m.executionStageIds.pop(); }, m => { m.stageCatalog[2].workgroupsZ = 45; },
    m => { m.stageOrder.reverse(); }, m => { m.layouts.SpecularCompactPixel.members[6].offset = 400; },
    m => { m.layouts.SpecularContinuationLeaf.members[2].offset = 48; },
    m => { m.binding.shadowReduce = 'read'; }]) {
    const bad = copy(input); mutate(bad.manifest);
    assert.throws(() => api.createSpecularShadowBatchTransport(bad));
  }
});

test('V3 struct, lane, cached policy, emitter policy and arithmetic drift reject', () => {
  for (const [file, before, after] of [
    ['specular-prepare.wgsl', '.pad = 0.0;', '.pad = 1.0;'],
    ['specular-expand.wgsl', 'queryLanes: array<f32, 5>', 'queryLanes: array<f32, 6>'],
    ['specular-shadow-query.wgsl', 'specularQueryLane = gid.z;', 'specularQueryLane = 0u;'],
    ['specular-shadow-query.wgsl', 'leaf.hit.emission > 0.001', 'leaf.hit.emission > 0.01'],
    ['specular-shadow-query.wgsl', 'let sample = specularQuerySample;', 'let sample = 0u;'],
    ['specular-shadow-query.wgsl', 'phase < 2u', 'phase < 1u'],
    ['specular-shadow-query.wgsl', 'lineLights[emitter - 1u]', 'lineLights[emitter]'],
    ['specular-shadow-query.wgsl', 'let sampleCount = 4;', 'let sampleCount = 3;'],
    ['specular-shadow-query.wgsl', 'specularQuerySample += 1u; return 1.0;', 'return 1.0;'],
    ['specular-shadow-reduce.wgsl', 'lane < 5u', 'lane < 4u'],
    ['specular-lighting.wgsl', '1u << sample', '1u << 0u'],
    ['specular-lighting.wgsl', 'u.flags0.z > 2.5', 'u.flags0.z > 2.75'],
    ['specular-lighting.wgsl', 'count == 0u', 'count == 1u'],
    ['specular-lighting.wgsl', 'let sampleCount = 4;', 'let sampleCount = 3;'],
    ['specular-lighting.wgsl', 'let pLight = pDiff', 'let pLight = 2.0 * pDiff'],
    ['specular-lighting.wgsl', 'if (leaf.hit.t < 0.0)', 'if (!(leaf.hit.t >= 0.0))'],
    ['specular-lighting.wgsl', 'specularCachedSample += 1u;', 'specularCachedSample += 2u;'],
  ]) {
    const bad = copy(input);
    assert.ok(bad.files[file].includes(before), before);
    bad.files[file] = bad.files[file].replace(before, after);
    assert.throws(() => api.createSpecularShadowBatchTransport(bad), /drift/, before);
  }
});

test('Naga validates all six modules with world relief and line lighting variants', { skip: !validator || !existsSync(validator) }, () => {
  for (const worldGeometry of [false, true]) for (const lineLighting of [true, false]) {
    const graph = api.createSpecularShadowBatchTransport(
      oldApi.createSpecularShadowQueryTransport(build({ worldGeometry, globalRelief: worldGeometry, lineLighting })));
    for (const [file, code] of Object.entries(graph.files)) {
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.equal(result.status, 0, file + '\n' + result.stdout + result.stderr);
    }
  }
});
