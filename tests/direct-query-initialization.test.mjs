import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('direct');
const api = h.window.EngineDirectQueryComposer;
const optimize = api.optimizeClearQueryInitialization;
assert.equal(typeof optimize, 'function', 'Direct initialization optimizer API required');
const params = { maxSpheres:32, worldGeometry:true, orbitalGeometry:false,
  primaryWater:false, cloudTransport:false, globalRelief:true,
  lineLighting:true, proPrimarySkyMiss:true };
const build = overrides => h.manifest.buildDirectTransportWGSL(h.ray, {...params, ...overrides});
const plain = value => JSON.parse(JSON.stringify(value));
const compact = source => source.replace(/\s+/g, '');
const prepare = 'direct-shadow-prepare.wgsl';
const body = 'direct-shadow-body.wgsl';
const character = 'direct-shadow-character.wgsl';
const reduce = 'direct-shadow-reduce.wgsl';
const reset = '  for (var i = 0u; i < 5u; i++) { directLocalStoreSample(recordIndex, i, DirectShadowSample()); }';
const base = build();
const original = api.composeClearDirectTransport(base);
const candidate = optimize(original);
const fn = (graph, file, name = 'directMain') => h.builder.functionRange(graph.files[file], name).text;
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const replace = (graph, file, before, after) => {
  assert.ok(graph.files[file].includes(before), `${file}: mutation anchor required`);
  graph.files[file] = graph.files[file].replace(before, after);
};

test('optimizer preserves inputs and all default factory outputs, including frozen inputs', () => {
  const factories = [() => build(), () => api.composeSkySolarTransport(base),
    () => api.composeSkySolarLocalTransport(base),
    () => h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base),
    () => api.composeClearDirectTransport(base)];
  const snapshots = factories.map(factory => JSON.stringify(factory()));
  const before = JSON.stringify({base, original});
  const frozen = freeze(plain(original));
  const result = optimize(frozen);
  assert.equal(JSON.stringify({base, original}), before);
  assert.equal(JSON.stringify(frozen), JSON.stringify(original));
  assert.deepEqual(plain(result), plain(candidate));
  assert.notEqual(result, frozen);
  assert.notEqual(result.files, frozen.files);
  assert.notEqual(result.manifest, frozen.manifest);
  assert.equal(Object.isFrozen(candidate), Object.isFrozen(original));
  assert.equal(Object.isFrozen(candidate.files), Object.isFrozen(original.files));
  assert.equal(Object.isFrozen(candidate.manifest), Object.isFrozen(original.manifest));
  factories.forEach((factory, i) => assert.equal(JSON.stringify(factory()), snapshots[i]));
  assert.ok(original.files[prepare].includes(reset));
  assert.equal(original.manifest.localQueryInitialization, undefined);
});

test('only the exact local reset loop changes; manifest ABI, catalog and execution order stay exact', () => {
  for (const lineLighting of [false, true]) {
    const input = api.composeClearDirectTransport(build({lineLighting}));
    const output = optimize(input);
    assert.equal(Object.keys(input.files).length, 18);
    assert.deepEqual(Object.keys(output), Object.keys(input));
    assert.deepEqual(Object.keys(output.files), Object.keys(input.files));
    assert.deepEqual(Object.keys(input.files).filter(file => input.files[file] !== output.files[file]), [prepare]);
    assert.equal(input.files[prepare].split(reset).length, 2);
    assert.equal(output.files[prepare], input.files[prepare].replace(reset, ''));
    const {localQueryInitialization, ...unchanged} = output.manifest;
    assert.deepEqual(plain(localQueryInitialization), {version:1, resetSamples:false});
    assert.ok(Object.isFrozen(localQueryInitialization));
    assert.deepEqual(plain(unchanged), plain(input.manifest));
    assert.equal(output.manifest.bytesPerPixel, 464);
    assert.equal(output.manifest.executionStageIds.length, lineLighting ? 59 : 19);
    for (const key of Object.keys(input).filter(key => !['files', 'manifest'].includes(key)))
      assert.deepEqual(plain(output[key]), plain(input[key]), key);
  }
});

test('F32 dispatch depth and source demand policies are unchanged at all mode boundaries', () => {
  for (const lineLighting of [false, true]) {
    const input = api.composeClearDirectTransport(build({lineLighting}));
    const output = optimize(input);
    const before = api.getQueryDispatchRules(input.manifest);
    const after = api.getQueryDispatchRules(output.manifest);
    assert.deepEqual(plain(after), plain(before));
    for (const mode of [-10, 0, .49999997, .5, 1.5, 1.5000001, 2.4999998,
      2.5, 2.50000001, 2.5000003, 3, undefined, null, NaN, Infinity])
      assert.deepEqual(api.resolveQueryDispatchDepths(after, mode),
        api.resolveQueryDispatchDepths(before, mode), String(mode));
    const oldDemand = api.getQueryDemandRules(input.manifest);
    const newDemand = api.getQueryDemandRules(output.manifest);
    assert.deepEqual(plain(newDemand), plain(oldDemand));
    for (const headlampIntensity of [0, .001, .001001, 1])
      for (const lineCount of [0, 1, 8, 2.5, undefined])
        assert.deepEqual(api.resolveQueryDispatchMask(newDemand, {headlampIntensity, lineCount}),
          api.resolveQueryDispatchMask(oldDemand, {headlampIntensity, lineCount}));
  }
});

test('missing, changed and already optimized inputs fail closed without mutation', async t => {
  for (const bad of [undefined, null, {}, base, candidate])
    assert.throws(() => optimize(bad));
  const mutations = [
    graph => { delete graph.files[prepare]; },
    graph => { delete graph.files[body]; },
    graph => { delete graph.files[character]; },
    graph => replace(graph, prepare, reset, ''),
    graph => replace(graph, prepare, reset, reset + '\n' + reset),
    graph => replace(graph, prepare, reset, reset.replace('i < 5u', 'i < 4u')),
    graph => replace(graph, prepare, 'skyExpected = 0u;', 'skyExpected = 1u;'),
    graph => replace(graph, prepare,
      'DirectShadowSample(origin, state, direction, distance)', 'DirectShadowSample(origin, state, direction, 0.0)'),
    graph => replace(graph, prepare, 'skyQueries[lane].state = 4u;', 'skyQueries[lane].state = 2u;'),
    graph => replace(graph, body, 'lane >= directStageRecords[recordIndex].skyExpected || lane >= 5u',
      'lane > directStageRecords[recordIndex].skyExpected || lane >= 5u'),
    graph => replace(graph, body, 'skyQueries[lane].state != 2u', 'skyQueries[lane].state != 4u'),
    graph => replace(graph, character, 'if (sample.state != 3u)', 'if (sample.state != 4u)'),
    graph => { graph.manifest.executionStageIds.pop(); },
    graph => { graph.manifest.stageCatalog[0].workgroupsZ = 2; },
    graph => { graph.manifest.shadowQueries.version = 1; },
    graph => { graph.manifest.localQueryInitialization = {version:1, resetSamples:false}; },
  ];
  for (const [i, mutate] of mutations.entries()) {
    await t.test(`mutation ${i}`, () => {
      const bad = plain(original);
      mutate(bad);
      const before = JSON.stringify(bad);
      assert.throws(() => optimize(bad), undefined, `mutation ${i}`);
      assert.equal(JSON.stringify(bad), before, `failed mutation ${i} changed input`);
    });
  }
});

test('actual body rejects count-zero and nonpending lanes before loading local ray fields', () => {
  const main = compact(fn(candidate, body));
  const start = main.indexOf('if(directStageRecords[recordIndex].skyActive==2u){');
  const end = main.indexOf('}elseif(directStageRecords[recordIndex].skyActive==3u)', start);
  assert.ok(start >= 0 && end > start);
  const local = main.slice(start, end);
  assert.match(local, /skyPhase!=directStageRecords\[recordIndex\]\.skyViewReady\+1u/);
  assert.match(local, /lane>=directStageRecords\[recordIndex\]\.skyExpected\|\|lane>=5u/);
  assert.match(local, /skyQueries\[lane\]\.state!=2u\)\{return;\}/);
  const guardEnd = local.indexOf('{return;}') + '{return;}'.length;
  assert.doesNotMatch(local.slice(0, guardEnd), /skyQueries\[lane\]\.(?:origin|position|root)|directLocalLoad\(/);
  assert.match(local.slice(guardEnd), /origin=directStageRecords\[recordIndex\]\.skyQueries\[lane\]\.origin/);
  assert.match(local.slice(guardEnd), /direction=directStageRecords\[recordIndex\]\.skyQueries\[lane\]\.position/);
  assert.ok(main.indexOf('intersectGravityBody(origin,direction)') > end);
  assert.ok(main.indexOf('directLocalLoad(recordIndex,lane)') > end);
});

test('actual character rejects count-zero before sample load and nonpending state before intersection', () => {
  const main = compact(fn(candidate, character));
  const countGuard = 'if(lane>=directStageRecords[recordIndex].skyExpected||lane>=select(5u,10u,sunQuery)){return;}';
  const countEnd = main.indexOf(countGuard) + countGuard.length;
  assert.ok(main.includes(countGuard));
  assert.doesNotMatch(main.slice(0, countEnd), /directLocalLoad\(|letquery=|sample\.(?:origin|direction|distance)/);
  const stateGuard = 'if(sample.state!=3u){return;}';
  const stateEnd = main.indexOf(stateGuard) + stateGuard.length;
  assert.ok(main.includes(stateGuard) && stateEnd > countEnd);
  assert.doesNotMatch(main.slice(0, stateEnd), /characterShadowBlocked\(|sample\.(?:origin|direction|distance)/);
  assert.match(main.slice(stateEnd), /characterShadowBlocked\(sample.origin,sample.direction,select\(sample.distance-0.02,1.0e20,sunQuery\)\)/);
  assert.equal(candidate.files[character], candidate.files['direct-sun-shadow-character.wgsl']);
});

test('near-source <=.04 clear path writes only state4; reducer reads state, never stale ray fields', () => {
  const store = compact(fn(candidate, prepare, 'directShadowStore'));
  assert.match(store, /if\(kind>=2u&&distance<=0.04\)\{directStageRecords\[index\]\.skyQueries\[lane\]\.state=4u;return;\}/);
  const shortEnd = store.indexOf('letdirection=');
  assert.ok(shortEnd > 0);
  assert.doesNotMatch(store.slice(0, shortEnd), /directLocalStoreSample\(|\.origin|\.position|\.root/);
  assert.match(store.slice(shortEnd), /directLocalStoreSample\(index,lane,DirectShadowSample\(origin,state,direction,distance\)\)/);
  const producer = compact(fn(candidate, prepare));
  assert.match(producer, /skyExpected=0u;/);
  assert.doesNotMatch(producer, /directLocalStoreSample\(/);
  const main = compact(fn(candidate, reduce));
  assert.match(main, /if\(count>0u\)\{/);
  assert.match(main, /for\(vari=0u;i<count;i\+\+\)\{letstate=directStageRecords\[recordIndex\]\.skyQueries\[i\]\.state;/);
  assert.match(main, /if\(state==4u\)\{sum\+=1.0;\}elseif\(state!=1u\)/);
  assert.doesNotMatch(main, /directLocalLoad\(|\.(?:origin|position|distance|root)\b|intersectGravityBody\(|characterShadowBlocked\(/);
  assert.equal(fn(candidate, prepare, 'directShadowStore'), fn(original, prepare, 'directShadowStore'));
  assert.equal(candidate.files[reduce], original.files[reduce]);
});

test('all 18 actual optimized modules validate through the existing Naga executable', t => {
  const validator = new URL('../native/target/debug/wgsl-validate.exe', import.meta.url);
  if (!existsSync(validator)) return t.skip('Existing Naga executable unavailable; no Cargo or GPU requested');
  assert.equal(Object.keys(candidate.files).length, 18);
  for (const [file, source] of Object.entries(candidate.files)) {
    const result = spawnSync(fileURLToPath(validator), [], {input:source, encoding:'utf8', timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${file}: ${result.stderr || result.stdout}`);
  }
});
