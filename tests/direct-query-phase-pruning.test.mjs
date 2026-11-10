import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('direct');
const api = h.window.EngineDirectQueryComposer;
const optimize = api.optimizeClearQueryPhases;
const plain = value => JSON.parse(JSON.stringify(value));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const params = {maxSpheres:32, worldGeometry:true, orbitalGeometry:false,
  primaryWater:false, cloudTransport:false, globalRelief:true, proPrimarySkyMiss:true};
const fixtures = [false, true].map(lineLighting => {
  const base = h.manifest.buildDirectTransportWGSL(h.ray, {...params, lineLighting});
  const clear = api.composeClearDirectTransport(base);
  const a = api.optimizeClearQueryInitialization(clear);
  const b = api.optimizeClearQueryStorageInitialization(a);
  return {lineLighting, base, clear, a, b};
});
const prefix = ['directPrepare', 'directSkyViewBody', 'directSkySunPrepare',
  'directSkySunBody', 'directSkyResolve'];
const suffix = ['directLighting', 'directSunShadowPrepare', 'directSunShadowBody',
  'directSunShadowCharacter', 'directSolarVisibility', 'directSolarAirPrepare',
  'directSolarAirBody', 'directSolarLighting', 'directCompose'];
const head = ['directShadowPrepare', 'directShadowCharacter', 'directShadowBody', 'directShadowReduce'];
const line = ['directShadowPrepare', 'directShadowBody', 'directShadowCharacter', 'directShadowReduce'];
const expectedSchedule = lines => [...prefix, ...head,
  ...Array.from({length:lines ? 8 : 0}, () => line).flat(), ...suffix];

// Preserve occurrence identity, not just the number of repeated stage IDs.
const retainedIndices = schedule => {
  let emitter = -1, body = 0;
  return Array.from(schedule.entries()).filter(([, id]) => {
    if (id === 'directShadowPrepare') { emitter++; body = 0; }
    if (id !== 'directShadowBody') return true;
    body++;
    return !(emitter === 0 ? body === 1 : body === 2);
  }).map(([index]) => index);
};
const replace = (graph, file, before, after) => {
  assert.ok(graph.files[file].includes(before), `${file}: mutation anchor required: ${before}`);
  graph.files[file] = graph.files[file].replace(before, after);
};

test('phase-pruning API is exported', () => {
  assert.equal(typeof optimize, 'function');
});

for (const fixture of fixtures) {
  const {lineLighting, base, clear, a, b} = fixture;
  const label = lineLighting ? 'nine emitters' : 'headlamp only';

  test(`${label}: exact 19->18 or 59->50 schedule, unchanged 18 modules/catalog/ABI`, () => {
    const before = JSON.stringify(fixture);
    const frozen = freeze(plain(b));
    const candidate = optimize(frozen);
    assert.equal(JSON.stringify(fixture), before);
    assert.equal(JSON.stringify(frozen), JSON.stringify(b));
    assert.notEqual(candidate, frozen);
    assert.notEqual(candidate.manifest, frozen.manifest);
    assert.equal(b.manifest.executionStageIds.length, lineLighting ? 59 : 19);
    assert.equal(candidate.manifest.executionStageIds.length, lineLighting ? 50 : 18);
    assert.deepEqual(plain(candidate.manifest.executionStageIds), expectedSchedule(lineLighting));
    const indices = retainedIndices(b.manifest.executionStageIds);
    assert.deepEqual(plain(candidate.manifest.executionStageIds), indices.map(i => b.manifest.executionStageIds[i]));
    assert.deepEqual(plain(candidate.manifest.stageOrder), expectedSchedule(lineLighting)
      .map(id => id.slice(6).replace(/^./, c => c.toLowerCase())));
    assert.equal(Object.keys(candidate.files).length, 18);
    assert.equal(candidate.manifest.stageCatalog.length, 18);
    assert.deepEqual(Object.keys(candidate), Object.keys(b));
    assert.deepEqual(Object.keys(candidate.files), Object.keys(b.files));
    for (const file of Object.keys(b.files)) assert.equal(candidate.files[file], b.files[file], file);
    assert.deepEqual(plain(candidate.manifest.stageCatalog), plain(b.manifest.stageCatalog));
    assert.equal(candidate.manifest.bytesPerPixel, 464);
    const {queryPhasePruning, executionStageIds, stageOrder, ...rest} = candidate.manifest;
    const {executionStageIds:oldIds, stageOrder:oldOrder, ...oldRest} = b.manifest;
    assert.deepEqual(plain(queryPhasePruning), {version:1, headlampFirstBody:false, lineSecondBody:false});
    assert.ok(Object.isFrozen(queryPhasePruning));
    assert.deepEqual(plain(rest), plain(oldRest));
    for (const key of Object.keys(b).filter(key => !['files', 'manifest'].includes(key)))
      assert.deepEqual(plain(candidate[key]), plain(b[key]), key);
  });

  test(`${label}: F32 mode depths retain exact surviving occurrence identity`, () => {
    const candidate = optimize(b);
    const rules = api.getQueryDispatchRules(candidate.manifest);
    assert.equal(rules.uniformIndex, 14);
    assert.equal(rules.rounding, 'f32');
    assert.ok(Object.isFrozen(rules));
    assert.ok(rules.intervals.every(rule => Object.isFrozen(rule) && Object.isFrozen(rule.depths)));
    const oldRules = api.getQueryDispatchRules(b.manifest);
    const indices = retainedIndices(b.manifest.executionStageIds);
    const modes = [[-1,1,1,1], [0,1,1,1], [.49999997,1,1,1], [.5,4,1,10],
      [1.5,4,1,10], [1.5000001,4,3,10], [2.4999998,4,3,10], [2.5,1,3,1],
      [2.50000001,1,3,1], [2.5000003,1,5,1], [3,1,5,1]];
    for (const [mode, headDepth, lineDepth, sunDepth] of modes) {
      const depths = api.resolveQueryDispatchDepths(rules, mode);
      const oldDepths = api.resolveQueryDispatchDepths(oldRules, mode);
      assert.deepEqual(Array.from(depths), indices.map(i => oldDepths[i]), `mode ${mode}`);
      let emitter = -1;
      candidate.manifest.executionStageIds.forEach((id, i) => {
        if (id === 'directShadowPrepare') emitter++;
        const stage = candidate.manifest.stageCatalog.find(stage => stage.id === id);
        const expected = ['directShadowBody', 'directShadowCharacter'].includes(id)
          ? emitter === 0 ? headDepth : lineDepth
          : ['directSunShadowBody', 'directSunShadowCharacter'].includes(id)
            ? sunDepth : stage.workgroupsZ ?? 1;
        assert.equal(depths[i], expected, `${mode}/${i}/${id}/${emitter}`);
        assert.ok(depths[i] <= (stage.workgroupsZ ?? 1));
      });
    }
    for (const mode of [undefined, null, NaN, Infinity, -Infinity, 1e99, '2', {}])
      assert.equal(api.resolveQueryDispatchDepths(rules, mode), null);
  });

  test(`${label}: local demand masks keep source identity and never dynamically mask Sun/Sky`, () => {
    const candidate = optimize(b);
    const rules = api.getQueryDemandRules(candidate.manifest);
    const oldRules = api.getQueryDemandRules(b.manifest);
    const indices = retainedIndices(b.manifest.executionStageIds);
    assert.deepEqual(plain(rules.optionalStageIds), ['directShadowBody', 'directShadowCharacter']);
    assert.deepEqual(plain(rules.sourceByOccurrence), indices.map(i => oldRules.sourceByOccurrence[i]));
    assert.ok(Object.isFrozen(rules.sourceByOccurrence));
    for (const headlampIntensity of [0, .001, .00100000001, .001001, 4, NaN, undefined])
      for (const lineCount of [0, 1, 3, 8, 3.00000001, 2.5, -1, 9, NaN, undefined]) {
        const demand = {headlampIntensity, lineCount};
        const mask = api.resolveQueryDispatchMask(rules, demand);
        const oldMask = api.resolveQueryDispatchMask(oldRules, demand);
        const expected = indices.map(i => oldMask?.[i] ?? true);
        assert.deepEqual(mask === null ? expected.map(() => true) : Array.from(mask), expected);
        assert.equal(mask === null, expected.every(Boolean));
        if (mask) assert.ok(Object.isFrozen(mask));
        let emitter = -1, omitted = 0;
        candidate.manifest.executionStageIds.forEach((id, i) => {
          if (id === 'directShadowPrepare') emitter++;
          const localQuery = rules.optionalStageIds.includes(id);
          assert.equal(rules.sourceByOccurrence[i], localQuery ? emitter : null, `${i}/${id}`);
          if (!localQuery) assert.equal(mask?.[i] ?? true, true, `${id} must remain mandatory`);
          if (mask?.[i] === false) omitted++;
        });
        if (headlampIntensity === 0 && lineCount === 0)
          assert.equal(omitted, lineLighting ? 18 : 2);
      }
  });

  test(`${label}: historical factories and old policies stay unpruned; convenience factory stays A+B`, () => {
    const factories = [() => h.manifest.buildDirectTransportWGSL(h.ray, {...params, lineLighting}),
      () => api.composeSkySolarTransport(base), () => api.composeSkySolarLocalTransport(base),
      () => h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base),
      () => api.composeClearDirectTransport(base), () => api.optimizeClearQueryInitialization(clear),
      () => api.optimizeClearQueryStorageInitialization(a), () => api.composeOptimizedClearDirectTransport(base)];
    const snapshots = factories.map(factory => JSON.stringify(factory()));
    const policies = [clear, a, b].map(graph => JSON.stringify([
      api.getQueryDispatchRules(graph.manifest), api.getQueryDemandRules(graph.manifest)]));
    assert.equal(policies[1], policies[0]);
    assert.equal(policies[2], policies[0]);
    optimize(b);
    factories.forEach((factory, i) => assert.equal(JSON.stringify(factory()), snapshots[i]));
    [clear, a, b].forEach((graph, i) => {
      assert.equal(graph.manifest.queryPhasePruning, undefined);
      assert.equal(graph.manifest.executionStageIds.length, lineLighting ? 59 : 19);
      assert.equal(JSON.stringify([api.getQueryDispatchRules(graph.manifest),
        api.getQueryDemandRules(graph.manifest)]), policies[i]);
    });
    assert.deepEqual(plain(api.composeOptimizedClearDirectTransport(base)), plain(b));
  });
}

test('missing prerequisites, double application and changed guards reject without mutation', async t => {
  const {base, clear, a, b} = fixtures[1];
  for (const bad of [undefined, null, {}, base, clear, a, optimize(b)])
    assert.throws(() => optimize(bad));
  const prepare = 'direct-shadow-prepare.wgsl';
  const body = 'direct-shadow-body.wgsl';
  const character = 'direct-shadow-character.wgsl';
  const mutations = [
    ['missing B marker', g => { delete g.manifest.queryStorageInitialization; }],
    ['wrong B version', g => { g.manifest.queryStorageInitialization.version = 2; }],
    ['primary storage reset', g => { g.manifest.queryStorageInitialization.primaryQueries = true; }],
    ['Sun storage reset', g => { g.manifest.queryStorageInitialization.sunQueries = true; }],
    ['schedule truncation', g => { g.manifest.executionStageIds.pop(); }],
    ['catalog depth', g => { g.manifest.stageCatalog[0].workgroupsZ = 2; }],
    ...[prepare, body, character].map(file => [`missing ${file}`, g => { delete g.files[file]; }]),
  ];
  const guardMutations = [
    ['local sample store forwards state', g => replace(g, prepare,
      'DirectSkyQuery(value.origin, 0.0, value.direction, value.state)',
      'DirectSkyQuery(value.origin, 0.0, value.direction, 2u)')],
    ['producer reads actual emitter cursor', g => replace(g, prepare,
      'let emitter = directStageRecords[recordIndex].skyViewReady;',
      'let emitter = 0u;')],
    ['character local sample load forwards state', g => replace(g, character,
      'return DirectShadowSample(query.origin, query.state, query.position,',
      'return DirectShadowSample(query.origin, 3u, query.position,')],
    ['producer kind-state mapping', g => replace(g, prepare,
      'select(2u, 3u, kind < 2u || kind == 3u)', 'select(3u, 2u, kind < 2u || kind == 3u)')],
    ['head store kind', g => replace(g, prepare,
      'directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 0u);',
      'directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 2u);')],
    ['line store kind', g => replace(g, prepare,
      'directShadowStore(recordIndex, i, pos, hit.normal, a + (b - a) * positions[i], 3u);',
      'directShadowStore(recordIndex, i, pos, hit.normal, a + (b - a) * positions[i], 0u);')],
    ['producer emitter boundary', g => replace(g, prepare,
      'if (emitter == 0u)', 'if (emitter == 1u)')],
    ['unexpected producer store call', g => replace(g, prepare,
      'directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 0u);',
      'directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 0u);\n'
      + '      directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 2u);')],
    ['body pending-state guard', g => replace(g, body,
      'skyQueries[lane].state != 2u', 'skyQueries[lane].state != 3u')],
    ['body phase guard', g => replace(g, body,
      'skyPhase != directStageRecords[recordIndex].skyViewReady + 1u',
      'skyPhase == directStageRecords[recordIndex].skyViewReady + 1u')],
    ['body count guard', g => replace(g, body,
      'skyExpected || lane >= 5u', 'skyExpected || lane >= 4u')],
    ['body state transition', g => replace(g, body,
      'select(3u, 4u, directStageRecords[recordIndex].skyViewReady == 0u)',
      'select(4u, 3u, directStageRecords[recordIndex].skyViewReady == 0u)')],
    ['character pending-state guard', g => replace(g, character,
      'if (sample.state != 3u)', 'if (sample.state != 2u)')],
    ['character state transition', g => replace(g, character,
      'select(4u, 2u, !sunQuery && directStageRecords[recordIndex].skyViewReady == 0u)',
      'select(2u, 4u, !sunQuery && directStageRecords[recordIndex].skyViewReady == 0u)')],
  ];
  for (const [name, mutate, error] of [...mutations,
    ...guardMutations.map(([name, mutate]) => [name, mutate, /phase|policy|schedule/i])]) await t.test(name, () => {
    const bad = plain(b);
    mutate(bad);
    const before = JSON.stringify(bad);
    assert.throws(() => optimize(bad), error, name);
    assert.equal(JSON.stringify(bad), before);
  });
});
