import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('direct');
const api = h.window.EngineDirectQueryComposer;
const optimize = api.optimizeClearQueryStorageInitialization;
assert.equal(typeof optimize, 'function');
assert.equal(typeof api.composeOptimizedClearDirectTransport, 'function');
const params = {maxSpheres:32, worldGeometry:true, orbitalGeometry:false,
  primaryWater:false, cloudTransport:false, globalRelief:true,
  lineLighting:true, proPrimarySkyMiss:true};
const build = overrides => h.manifest.buildDirectTransportWGSL(h.ray, {...params, ...overrides});
const plain = value => JSON.parse(JSON.stringify(value));
const compact = value => value.replace(/\s+/g, '');
const primary = 'direct-prepare.wgsl';
const sun = 'direct-sun-shadow-prepare.wgsl';
const sky = 'direct-sky-sun-prepare.wgsl';
const body = 'direct-sky-view-body.wgsl';
const character = 'direct-sun-shadow-character.wgsl';
const initial = `  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0,
    -1.0, select(2u, 1u, viewPending), 0u, skyRequested, 0u, 0u, array<DirectSkyQuery, 13>());`;
const metadata = `  directStageRecords[recordIndex].color = color;
  directStageRecords[recordIndex].solarVisibility = 1.0;
  directStageRecords[recordIndex].skyViewRoot = -1.0;
  directStageRecords[recordIndex].skyViewReady = select(2u, 1u, viewPending);
  directStageRecords[recordIndex].skyPhase = 0u;
  directStageRecords[recordIndex].skyActive = skyRequested;
  directStageRecords[recordIndex].skyError = 0u;
  directStageRecords[recordIndex].skyExpected = 0u;`;
const sunReset = '  for (var lane = 0u; lane < 10u; lane++) { directStageRecords[recordIndex].skyQueries[lane] = DirectSkyQuery(); }';
const skyReset = 'for (var i = 0u; i < 13u; i++) { directStageRecords[recordIndex].skyQueries[i] = DirectSkyQuery(); }';
const biasedOrigin = 'directStageRecords[recordIndex].skyQueries[0].origin = uCamPos() + localUp * SURFACE_RAY_BIAS;';
const base = build();
const clear = api.composeClearDirectTransport(base);
const input = api.optimizeClearQueryInitialization(clear);
const candidate = optimize(input);
const fn = (graph, file, name = 'directMain') => h.builder.functionRange(graph.files[file], name).text;
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const replace = (graph, file, before, after) => {
  assert.ok(graph.files[file].includes(before), `${file}: mutation anchor required: ${before}`);
  graph.files[file] = graph.files[file].replace(before, after);
};

test('B pass and convenience composition preserve inputs and default factories, including frozen graphs', () => {
  const factories = [() => build(), () => api.composeSkySolarTransport(base),
    () => api.composeSkySolarLocalTransport(base), () => api.composeClearDirectTransport(base),
    () => api.optimizeClearQueryInitialization(clear),
    () => h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base)];
  const snapshots = factories.map(factory => JSON.stringify(factory()));
  const before = JSON.stringify({base, clear, input});
  const frozen = freeze(plain(input));
  const result = optimize(frozen);
  assert.equal(JSON.stringify({base, clear, input}), before);
  assert.equal(JSON.stringify(frozen), JSON.stringify(input));
  assert.deepEqual(plain(result), plain(candidate));
  assert.notEqual(result, frozen);
  assert.notEqual(result.files, frozen.files);
  assert.notEqual(result.manifest, frozen.manifest);
  assert.deepEqual(plain(api.composeOptimizedClearDirectTransport(freeze(plain(base)))), plain(candidate));
  assert.equal(JSON.stringify({base, clear, input}), before);
  factories.forEach((factory, i) => assert.equal(JSON.stringify(factory()), snapshots[i]));
  assert.equal(input.manifest.queryStorageInitialization, undefined);
  assert.equal(clear.manifest.localQueryInitialization, undefined);
});

test('exactly two leaves change; eight metadata writes replace the whole struct and only the Sun reset disappears', () => {
  for (const lineLighting of [false, true]) {
    const a = api.optimizeClearQueryInitialization(api.composeClearDirectTransport(build({lineLighting})));
    const b = optimize(a);
    assert.equal(Object.keys(a.files).length, 18);
    assert.deepEqual(Object.keys(b), Object.keys(a));
    assert.deepEqual(Object.keys(b.files), Object.keys(a.files));
    assert.deepEqual(Object.keys(a.files).filter(file => a.files[file] !== b.files[file]), [primary, sun]);
    assert.equal(a.files[primary].split(initial).length, 2);
    assert.equal(a.files[sun].split(sunReset).length, 2);
    assert.equal(b.files[primary], a.files[primary].replace(initial, metadata));
    assert.equal(b.files[sun], a.files[sun].replace(sunReset, ''));
    assert.equal((metadata.match(/directStageRecords\[recordIndex\]\./g) || []).length, 8);
    const {queryStorageInitialization, ...unchanged} = b.manifest;
    assert.deepEqual(plain(queryStorageInitialization), {version:1, primaryQueries:false, sunQueries:false});
    assert.ok(Object.isFrozen(queryStorageInitialization));
    assert.deepEqual(plain(unchanged), plain(a.manifest));
    assert.equal(b.manifest.bytesPerPixel, 464);
    assert.equal(b.manifest.executionStageIds.length, lineLighting ? 59 : 19);
    for (const key of Object.keys(a).filter(key => !['files', 'manifest'].includes(key)))
      assert.deepEqual(plain(b[key]), plain(a[key]), key);
    assert.deepEqual(plain(api.composeOptimizedClearDirectTransport(build({lineLighting}))), plain(b));
  }
});

test('dispatch boundaries and source demand remain unchanged', () => {
  const oldRules = api.getQueryDispatchRules(input.manifest);
  const newRules = api.getQueryDispatchRules(candidate.manifest);
  assert.deepEqual(plain(newRules), plain(oldRules));
  for (const mode of [-1, 0, .49999997, .5, 1.5, 1.5000001, 2.4999998, 2.5, 2.5000003, 3, NaN, Infinity, undefined])
    assert.deepEqual(api.resolveQueryDispatchDepths(newRules, mode), api.resolveQueryDispatchDepths(oldRules, mode));
  const oldDemand = api.getQueryDemandRules(input.manifest);
  const newDemand = api.getQueryDemandRules(candidate.manifest);
  assert.deepEqual(plain(newDemand), plain(oldDemand));
  for (const headlampIntensity of [0, .001, .001001, 1])
    for (const lineCount of [0, 1, 8, 2.5, undefined])
      assert.deepEqual(api.resolveQueryDispatchMask(newDemand, {headlampIntensity, lineCount}),
        api.resolveQueryDispatchMask(oldDemand, {headlampIntensity, lineCount}));
});

test('missing A pass, missing sources, changed guards and double application reject without mutating input', async t => {
  for (const bad of [undefined, null, {}, base, clear, candidate]) assert.throws(() => optimize(bad));
  const mutations = [
    ['missing A marker', g => { delete g.manifest.localQueryInitialization; }],
    ['wrong A version', g => { g.manifest.localQueryInitialization.version = 2; }],
    ['A reset enabled', g => { g.manifest.localQueryInitialization.resetSamples = true; }],
    ...[primary, sun, sky, body, character].map(file => [`missing ${file}`, g => { delete g.files[file]; }]),
    ['missing primary init', g => replace(g, primary, initial, '')],
    ['duplicate primary init', g => replace(g, primary, initial, initial + '\n' + initial)],
    ['changed primary init', g => replace(g, primary, initial, initial.replace('color, 1.0', 'color, 0.0'))],
    ['missing Sun reset', g => replace(g, sun, sunReset, '')],
    ['duplicate Sun reset', g => replace(g, sun, sunReset, sunReset + '\n' + sunReset)],
    ['changed Sun reset', g => replace(g, sun, sunReset, sunReset.replace('10u', '9u'))],
    ['biased origin', g => replace(g, primary, biasedOrigin, biasedOrigin.replace('SURFACE_RAY_BIAS', '0.0'))],
    ['phase0 pending guard', g => replace(g, body, 'skyViewReady != 1u', 'skyViewReady != 2u')],
    ['sky 13 reset', g => replace(g, sky, skyReset, skyReset.replace('13u', '12u'))],
    ['full Sun store', g => replace(g, sun, 'DirectSkyQuery(origin, 0.0, direction, state)', 'DirectSkyQuery(origin, 0.0, direction, 0u)')],
    ['Sun count zero', g => replace(g, sun, 'skyExpected = 0u;', 'skyExpected = 1u;')],
    ['Sun body count', g => replace(g, body, 'skyExpected || lane >= 10u', 'skyExpected || lane >= 9u')],
    ['Sun body state', g => {
      const start = g.files[body].indexOf('} else if (directStageRecords[recordIndex].skyActive == 3u)');
      assert.ok(start >= 0);
      g.files[body] = g.files[body].slice(0, start) + g.files[body].slice(start).replace('state != 2u', 'state != 3u');
    }],
    ['character count', g => replace(g, character, 'lane >= select(5u, 10u, sunQuery)', 'lane > select(5u, 10u, sunQuery)')],
    ['character state', g => replace(g, character, 'if (sample.state != 3u)', 'if (sample.state != 2u)')],
    ['schedule', g => { g.manifest.executionStageIds.pop(); }],
    ['catalog', g => { g.manifest.stageCatalog[0].workgroupsZ = 2; }],
  ];
  for (const [name, mutate] of mutations) await t.test(name, () => {
    const bad = plain(input);
    mutate(bad);
    const before = JSON.stringify(bad);
    assert.throws(() => optimize(bad), undefined, name);
    assert.equal(JSON.stringify(bad), before);
  });
});

test('small-body pending view keeps biased query0 origin and the guarded phase0 consumer', () => {
  const main = compact(fn(candidate, primary));
  assert.match(main, /letviewPending=skyRequested==1u&&uGravityBodyRadius\(\)<=1.0;/);
  assert.ok(main.includes(compact(metadata)));
  assert.match(main, /if\(viewPending\)\{letlocalUp=normalize\(uCamPos\(\)-uBodyCenter\(\)\);/);
  assert.ok(main.includes(compact(biasedOrigin)));
  assert.doesNotMatch(main, /DirectCompactPixel\(|array<DirectSkyQuery,13>\(/);
  assert.equal(fn(candidate, body), fn(input, body));
  assert.match(compact(fn(candidate, body)), /elseif\(phase==0u\)\{if\(lane!=0u\|\|directStageRecords\[recordIndex\]\.skyViewReady!=1u\)\{return;\}origin=directStageRecords\[recordIndex\]\.skyQueries\[0\]\.origin;/);
});

test('sky-Sun still resets all 13 slots before partial solar/scatter preparation', () => {
  assert.equal(candidate.files[sky], input.files[sky]);
  const main = fn(candidate, sky);
  const reset = main.indexOf(skyReset);
  assert.ok(reset >= 0);
  assert.ok(main.indexOf('skyExpected = 0u;') < reset);
  assert.ok(main.indexOf('if (u.atmosphereParams.z > 0.5)') > reset);
  assert.ok(main.indexOf('directSkyStoreSolar(') > reset);
  assert.ok(main.indexOf('directSkyPrepareScatter(') > reset);
});

test('Sun stores fully initialize every counted lane and retain canonical sample math', () => {
  for (const name of ['directSunStore', 'directionalShadow', 'shadeSolarVisibility'])
    assert.equal(fn(candidate, sun, name), fn(input, sun, name), name);
  assert.match(compact(fn(candidate, sun, 'directSunStore')),
    /skyQueries\[lane\]=DirectSkyQuery\(origin,0.0,direction,state\);/);
  const gather = compact(fn(candidate, sun, 'directionalShadow'));
  assert.match(gather, /directSunStore\(0u,ro,lightDir,select\(3u,2u,receiverIsGravityBody<0.5\)\);directStageRecords\[directSunRecord\]\.skyExpected=1u;/);
  assert.match(gather, /varsampleCount=10;/);
  assert.match(gather, /for\(vari=0;i<12;i=i\+1\)\{if\(i>=sampleCount\)\{break;\}/);
  assert.match(gather, /letstate=select\(select\(3u,2u,receiverIsGravityBody<0.5\),1u,blocked\);directSunStore\(u32\(i\),sampleRo,dir,state\);\}directStageRecords\[directSunRecord\]\.skyExpected=u32\(sampleCount\);/);
  assert.match(gather, /directSunStore\(0u,ro,lightDir,3u\);directStageRecords\[directSunRecord\]\.skyExpected=1u;/);
  const main = compact(fn(candidate, sun));
  assert.ok(main.indexOf('skyExpected=0u;') < main.indexOf('shadeSolarVisibility('));
  assert.doesNotMatch(main, /DirectSkyQuery\(\)/);
});

test('count-zero, body state and character guards precede stale ray reads; reducers stay unchanged', () => {
  const main = compact(fn(candidate, body));
  assert.match(main, /skyActive==3u\)\{if\(phase!=1u\|\|lane>=directStageRecords\[recordIndex\]\.skyExpected\|\|lane>=10u\|\|directStageRecords\[recordIndex\]\.skyQueries\[lane\]\.state!=2u\)\{return;\}origin=/);
  const char = compact(fn(candidate, character));
  const guard = 'if(lane>=directStageRecords[recordIndex].skyExpected||lane>=select(5u,10u,sunQuery)){return;}';
  const end = char.indexOf(guard) + guard.length;
  assert.ok(char.includes(guard));
  assert.doesNotMatch(char.slice(0, end), /letquery=|directLocalLoad\(|characterShadowBlocked\(/);
  const stateGuard = char.indexOf('if(sample.state!=3u){return;}');
  const intersection = char.indexOf('characterShadowBlocked(sample.origin');
  assert.ok(stateGuard > end && intersection > stateGuard);
  for (const file of [body, character, 'direct-solar-visibility.wgsl', 'direct-shadow-reduce.wgsl'])
    assert.equal(candidate.files[file], input.files[file], file);
  assert.match(compact(fn(candidate, 'direct-solar-visibility.wgsl')), /if\(!invalid&&count>0u\)\{/);
});

test('all 18 actual optimized modules validate with existing Naga, without Cargo or GPU', t => {
  const validator = new URL('../native/target/debug/wgsl-validate.exe', import.meta.url);
  if (!existsSync(validator)) return t.skip('Existing Naga executable unavailable; no Cargo or GPU requested');
  assert.equal(Object.keys(candidate.files).length, 18);
  for (const [file, source] of Object.entries(candidate.files)) {
    const result = spawnSync(fileURLToPath(validator), [], {input:source, encoding:'utf8', timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${file}: ${result.stderr || result.stdout}`);
  }
});
