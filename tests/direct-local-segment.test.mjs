import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { boundDirectLocalReliefQueries } from '../tools/research/direct-local-segment.mjs';

const h = await loadRayTransport('direct');
const api = h.window.EngineDirectQueryComposer;
const options = {functionRange:h.builder.functionRange};
const bound = graph => boundDirectLocalReliefQueries(graph, options);
const plain = value => JSON.parse(JSON.stringify(value));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const bodyFiles = ['direct-sky-view-body.wgsl', 'direct-sky-sun-body.wgsl',
  'direct-shadow-body.wgsl', 'direct-sun-shadow-body.wgsl', 'direct-solar-air-body.wgsl'];
const bodyFile = 'direct-shadow-body.wgsl';
const params = {maxSpheres:32, worldGeometry:true, orbitalGeometry:false,
  primaryWater:false, cloudTransport:false, globalRelief:true, proPrimarySkyMiss:true};
const fixtures = [false, true].map(lineLighting => {
  const base = h.manifest.buildDirectTransportWGSL(h.ray, {...params, lineLighting});
  const optimized = api.composeOptimizedClearDirectTransport(base);
  return {lineLighting, base, optimized, graph:api.optimizeClearQueryPhases(optimized)};
});
const range = (source, name) => options.functionRange(source, name).text;
const entryGuard = '  if (directLocalSegmentEnabled && tEnter >= directLocalSegmentEnd) { return miss; }\n';
const stepGuard = '    if (directLocalSegmentEnabled && tNext >= directLocalSegmentEnd) { return miss; }\n';
const mainInsert = `  directLocalSegmentEnabled = directStageRecords[recordIndex].skyActive == 2u;
  directLocalSegmentEnd = 1.0e12;
  if (directLocalSegmentEnabled) {
    directLocalSegmentEnd = directLocalLoad(recordIndex, lane).distance - 0.02;
  }
`;
const declarations = '\nvar<private> directLocalSegmentEnabled:bool;\nvar<private> directLocalSegmentEnd:f32;\n';
const removeOnce = (source, insertion) => {
  assert.equal(source.split(insertion).length, 2, `exactly one insertion: ${insertion}`);
  return source.replace(insertion, '');
};
const mutateBody = (graph, before, after, functionName) => {
  for (const file of bodyFiles) {
    const source = graph.files[file];
    const target = functionName ? range(source, functionName) : source;
    assert.ok(target.includes(before), `${file}: mutation anchor ${before}`);
    graph.files[file] = functionName
      ? source.replace(target, target.replace(before, after)) : source.replace(before, after);
  }
};

test('local segment requires the caller-provided canonical function selector', () => {
  const graph = fixtures[0].graph;
  for (const selector of [undefined, {}, {functionRange:null}, {functionRange:1}])
    assert.throws(() => boundDirectLocalReliefQueries(graph, selector));
  const calls = [];
  boundDirectLocalReliefQueries(graph, {functionRange:(source, name) => {
    calls.push(name);
    return options.functionRange(source, name);
  }});
  for (const name of ['directMain', 'intersectGlobalReliefDistance', 'intersectGravityBodyDistanceHit'])
    assert.ok(calls.includes(name), `canonical selector used for ${name}`);
});

for (const {lineLighting, graph} of fixtures) {
  const label = lineLighting ? 'line capacity' : 'head capacity';

  test(`${label}: frozen input, exact schedule/catalog/464B ABI and five identical changed aliases`, () => {
    const input = freeze(plain(graph));
    const snapshot = JSON.stringify(input);
    const output = bound(input);
    assert.equal(JSON.stringify(input), snapshot);
    assert.notEqual(output, input);
    assert.notEqual(output.files, input.files);
    assert.notEqual(output.manifest, input.manifest);
    assert.deepEqual(Object.keys(output), Object.keys(input));
    assert.deepEqual(Object.keys(output.files), Object.keys(input.files));
    assert.equal(output.manifest.bytesPerPixel, 464);
    assert.equal(output.manifest.executionStageIds.length, lineLighting ? 50 : 18);
    const {localReliefSegment, ...rest} = output.manifest;
    assert.deepEqual(plain(localReliefSegment), {version:1, naturalSteps:true});
    assert.ok(Object.isFrozen(localReliefSegment));
    assert.deepEqual(plain(rest), plain(input.manifest));
    const changed = Object.keys(input.files).filter(file => output.files[file] !== input.files[file]);
    assert.deepEqual(changed.sort(), [...bodyFiles].sort());
    for (const file of bodyFiles) assert.equal(output.files[file], output.files[bodyFile], file);
    const ids = output.manifest.stageCatalog.filter(stage => bodyFiles.includes(stage.file)).map(stage => stage.id);
    assert.deepEqual([...ids].sort(), ['directSkyViewBody', 'directSkySunBody', 'directShadowBody',
      'directSunShadowBody', 'directSolarAirBody'].sort());
    for (const key of Object.keys(input).filter(key => !['files', 'manifest'].includes(key)))
      assert.deepEqual(plain(output[key]), plain(input[key]), key);
  });

  test(`${label}: only four byte-reversible inserts, unchanged natural steps and root interpolation`, () => {
    const output = bound(graph);
    const before = graph.files[bodyFile], after = output.files[bodyFile];
    let restored = after;
    for (const insertion of [entryGuard, stepGuard, mainInsert, declarations])
      restored = removeOnce(restored, insertion);
    assert.equal(restored, before, 'all original module bytes retained');
    assert.ok(after.endsWith(declarations), 'private declarations at module end only');
    const march = range(after, 'intersectGlobalReliefDistance');
    assert.equal(removeOnce(removeOnce(march, entryGuard), stepGuard),
      range(before, 'intersectGlobalReliefDistance'));
    assert.ok(march.includes(entryGuard + '  let rdLen = length(rd);'));
    assert.ok(march.indexOf(entryGuard) < march.indexOf('globalReliefTraceSample(ro + rd * t,'));
    assert.ok(march.includes('    if (tNext >= tExit - 1.0e-12) { return miss; }\n'
      + stepGuard + '    t = tNext;'));
    assert.ok(march.indexOf(stepGuard) > march.indexOf('return tHit;'));
    assert.equal((march.match(/directLocalSegmentEnd/g) || []).length, 2,
      'cutoff only participates in miss guards, never step/clamp/interpolation math');
    for (const name of ['intersectGravityBody', 'intersectGravityBodyDistanceHit', 'directLocalLoad'])
      assert.equal(range(after, name), range(before, name), name);
    const main = range(after, 'directMain');
    assert.equal(removeOnce(main, mainInsert), range(before, 'directMain'));
    assert.ok(main.includes(mainInsert + '  let root = intersectGravityBody(origin, direction);'));
    assert.equal((main.match(/directLocalSegmentEnabled\s*=/g) || []).length, 1,
      'Sun/Sky invocation resets enabled=false rather than retaining local state');
    assert.equal((main.match(/directLocalSegmentEnd\s*=/g) || []).length, 2);
    assert.deepEqual(plain(bound(graph)), plain(output), 'deterministic, not stateful');
  });
}

test('unsupported prerequisites, double apply and missing global relief reject without mutation', async t => {
  for (const fixture of fixtures) {
    for (const bad of [undefined, null, {}, fixture.base, fixture.optimized, bound(fixture.graph)])
      assert.throws(() => bound(bad));
  }
  const mutations = [
    ['missing C marker', g => { delete g.manifest.queryPhasePruning; }],
    ['wrong C version', g => { g.manifest.queryPhasePruning.version = 2; }],
    ['missing B marker', g => { delete g.manifest.queryStorageInitialization; }],
    ['existing segment marker', g => { g.manifest.localReliefSegment = {version:1}; }],
    ['missing relief function', g => mutateBody(g, 'fn intersectGlobalReliefDistance(', 'fn removedReliefDistance(')],
    ...bodyFiles.map(file => [`missing alias ${file}`, g => { delete g.files[file]; }]),
    ['unequal aliases', g => { g.files[bodyFile] += '\n'; }],
    ['already inserted private state', g => mutateBody(g, 'fn directMain(',
      'var<private> directLocalSegmentEnabled:bool;\nfn directMain(')],
  ];
  for (const [name, mutate] of mutations) await t.test(name, () => {
    const bad = plain(fixtures[1].graph);
    mutate(bad);
    const snapshot = JSON.stringify(bad);
    assert.throws(() => bound(freeze(bad)), undefined, name);
    assert.equal(JSON.stringify(bad), snapshot);
  });
});

test('canonical source and admission guard mutations fail closed with identical aliases', async t => {
  const mutations = [
    ['root call', 'let root = intersectGravityBody(origin, direction);', 'let root = 0.0;'],
    ['initial sample boundary', '  let rdLen = length(rd);', '  let rdLen = 1.0;', 'intersectGlobalReliefDistance'],
    ['natural step commit', '    t = tNext;', '    t = tNext + 0.01;'],
    ['max interval', 'let tExit = min(maxT, shell.y);', 'let tExit = shell.y;'],
    ['root clamp', 'tHit = clamp(tHit, tEnter, tExit);', 'tHit = clamp(tHit, minT, maxT);'],
    ['canonical relief call', 'intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)',
      'intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e6)'],
    ['local distance predicate', 'distance < sample.distance - 0.02', 'distance < sample.distance - 0.03'],
    ['pending state', 'skyQueries[lane].state != 2u) { return; }',
      'skyQueries[lane].state != 3u) { return; }'],
    ['sample load', 'let sample = directLocalLoad(recordIndex, lane);', 'let sample = DirectShadowSample();'],
  ];
  for (const [name, before, after, functionName] of mutations) await t.test(name, () => {
    const bad = plain(fixtures[1].graph);
    mutateBody(bad, before, after, functionName);
    const snapshot = JSON.stringify(bad);
    assert.throws(() => bound(freeze(bad)), undefined, name);
    assert.equal(JSON.stringify(bad), snapshot);
  });
});
