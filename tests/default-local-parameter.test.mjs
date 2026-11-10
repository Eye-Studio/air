import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {parameterizeDefaultLocalRelief} from '../tools/research/default-local-parameter.mjs';

const h = await loadRayTransport('direct');
const options = {functionRange:h.builder.functionRange};
const params = {maxSpheres:32,worldGeometry:true,orbitalGeometry:false,
  primaryWater:false,cloudTransport:false,globalRelief:true,proPrimarySkyMiss:true};
const file = 'direct-lighting.wgsl';
const get = (source,name) => options.functionRange(source,name).text;
const count = (source,pattern) => [...source.matchAll(pattern)].length;
const make = overrides => h.manifest.buildDirectTransportWGSL(
  h.manifest.createRuntimeRaySourceProvider(h.ray),{...params,...overrides});
const replaceOnce = (source,before,after) => {
  assert.equal(source.split(before).length,2,`unique test boundary: ${before}`);
  return source.replace(before,after);
};

for (const lineLighting of [false,true]) {
  const graph = make({lineLighting});
  const before = graph.files[file];
  const callers = [['headlampShadow','lightDir'],['headlampShadowBlocked','lightDir'],
    ...(lineLighting ? [['lineLightSampleVisibility','dir']] : [])];

  test(`parameterized ordinary Direct preserves graph and input, line=${lineLighting}`, () => {
    const snapshot = JSON.stringify(graph);
    const result = parameterizeDefaultLocalRelief(graph,options);
    assert.equal(JSON.stringify(graph),snapshot,'input graph must not mutate');
    assert.notEqual(result,graph);
    assert.notEqual(result.files,graph.files);
    assert.notEqual(result.manifest,graph.manifest);
    assert.equal(result.manifest.bytesPerPixel,16);
    assert.equal(result.manifest.primaryWater,false);
    assert.equal(result.manifest.stageOrder.length,5);
    assert.deepEqual(result.manifest.stageOrder,graph.manifest.stageOrder);
    assert.deepEqual(result.manifest.stages,graph.manifest.stages);
    assert.deepEqual(Object.keys(result.files),Object.keys(graph.files));
    assert.deepEqual(result.manifest.localReliefSegment,
      {version:2,naturalSteps:true,defaultGraph:true,parameterized:true});
    const {localReliefSegment,...unchangedManifest} = result.manifest;
    assert.equal(JSON.stringify(unchangedManifest),JSON.stringify(graph.manifest));
    for (const [name,source] of Object.entries(graph.files))
      if (name !== file) assert.equal(result.files[name],source,`${name} byte identity`);
    assert.equal(JSON.stringify(parameterizeDefaultLocalRelief(graph,options)),JSON.stringify(result));
    assert.throws(() => parameterizeDefaultLocalRelief(result,options),'reject already transformed graph');
  });

  test(`explicit finite parameter and exact canonical bytes, line=${lineLighting}`, () => {
    const after = parameterizeDefaultLocalRelief(graph,options).files[file];
    assert.doesNotMatch(after,/\bdefaultLocalSegment(?:Enabled|End)\b/);
    assert.deepEqual(after.match(/^var<private>.*$/gm),before.match(/^var<private>.*$/gm));
    const functions = source => [...source.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]).sort();
    assert.deepEqual(functions(after),[...functions(before),'defaultLocalSegmentRoot'].sort(),
      'only a scalar forwarding helper may be added; no duplicated marcher');
    assert.equal(count(after,/\bintersectGlobalReliefDistance\s*\(/g),2,'one definition and one call');
    assert.equal(count(before,/\bintersectGravityBodyDistanceHit\s*\(/g),2);
    assert.equal(count(after,/\bintersectGravityBodyDistanceHit\s*\(/g),3);
    assert.equal(count(after,/\bdefaultLocalSegmentRoot\s*\(/g),callers.length + 1);
    assert.doesNotMatch(before,/\bfn intersectGlobalRelief\(/,'normal-relief wrapper is pruned');

    const march = get(after,'intersectGlobalReliefDistance');
    let restoredMarch = replaceOnce(march,'maxT: f32, stopT: f32','maxT: f32');
    restoredMarch = replaceOnce(restoredMarch,
      '  if (stopT < 1.0e12 && tEnter >= stopT) { return miss; }\n','');
    restoredMarch = replaceOnce(restoredMarch,
      '    if (stopT < 1.0e12 && tNext >= stopT) { return miss; }\n','');
    assert.equal(restoredMarch,get(before,'intersectGlobalReliefDistance'),
      'maxT, natural endpoints, retries, tolerance and interpolation remain byte exact');
    assert.ok(march.indexOf('if (stopT < 1.0e12 && tNext >= stopT)') > march.indexOf('return tHit;'),
      'finite exit cannot precede either endpoint-hit or interpolated-hit tests');
    assert.ok(march.indexOf('if (stopT < 1.0e12 && tEnter >= stopT)') < march.indexOf('let rdLen'));
    let restoredBody = replaceOnce(get(after,'intersectGravityBodyDistanceHit'),
      'rd: vec3f, stopT: f32','rd: vec3f');
    restoredBody = replaceOnce(restoredBody,
      'intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12, stopT)',
      'intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)');
    assert.equal(restoredBody,get(before,'intersectGravityBodyDistanceHit'));
    assert.equal(get(after,'intersectGravityBody'),
      get(before,'intersectGravityBody').replace('intersectGravityBodyDistanceHit(ro, rd)',
        'intersectGravityBodyDistanceHit(ro, rd, 1.0e12)'));
    const root = get(after,'defaultLocalSegmentRoot');
    assert.equal(root,'fn defaultLocalSegmentRoot(ro: vec3f, rd: vec3f, end: f32) -> f32 {\n'
      + '  return intersectGravityBodyDistanceHit(ro, rd, end).t;\n}');

    const changedFunctions = ['intersectGlobalReliefDistance','intersectGravityBodyDistanceHit',
      'intersectGravityBody',...callers.map(([name]) => name)];
    for (const [name,direction] of callers) {
      assert.equal(get(after,name),replaceOnce(get(before,name),
        `intersectGravityBody(ro, ${direction})`,
        `defaultLocalSegmentRoot(ro, ${direction}, distToLight - 0.02)`),
      `${name}: retain emitter cutoff, bias, character and other occluder behavior`);
    }
    let recovered = after;
    for (const name of changedFunctions) recovered = replaceOnce(recovered,get(after,name),get(before,name));
    assert.equal(recovered.slice(0,before.length),before,'all original bytes outside approved functions unchanged');
    assert.equal(recovered.slice(before.length).trim(),root,'only the forwarding helper is appended');
  });

  test(`parameter rewrite rejects canonical source drift without mutation, line=${lineLighting}`, () => {
    const mutations = [
      ['    t = tNext;','    t = tNext + 0.001;'],
      ['let tExit = min(maxT, shell.y);','let tExit = shell.y;'],
      ['var tNext = min(t + stepT, tExit);','var tNext = min(t + stepT, 20.0);'],
      ['tHit = clamp(tHit, tEnter, tExit);','tHit = clamp(tHit, minT, maxT);'],
      ['intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)',
        'intersectGlobalReliefDistance(ro, rd, 0.02, 1.0e12)'],
      ['return intersectGravityBodyDistanceHit(ro, rd).t;',
        'return intersectGravityBodyDistanceHit(ro, -rd).t;'],
      ['fn intersectGravityBodyDistanceHit(ro: vec3f, rd: vec3f)',
        'fn intersectGravityBodyDistanceHit(ro: vec3f, direction: vec3f)'],
    ];
    for (const [name,direction] of callers) {
      const original = get(before,name);
      mutations.push([original,replaceOnce(original,`intersectGravityBody(ro, ${direction})`,
        `intersectGravityBody(ro, -${direction})`)]);
    }
    for (const [from,to] of mutations) {
      const drift = {...graph,files:{...graph.files,[file]:replaceOnce(before,from,to)}};
      const snapshot = JSON.stringify(drift);
      assert.throws(() => parameterizeDefaultLocalRelief(drift,options),from);
      assert.equal(JSON.stringify(drift),snapshot,'rejected input must not mutate');
    }
  });
}

test('parameter rewrite rejects unqualified graphs and missing source selector', () => {
  const graph = make({});
  for (const selector of [undefined,{}, {functionRange:null}])
    assert.throws(() => parameterizeDefaultLocalRelief(graph,selector));
  const rejected = [undefined,{},make({globalRelief:false}),make({primaryWater:true}),
    {...graph,files:{}},
    {...graph,manifest:{...graph.manifest,bytesPerPixel:464}},
    {...graph,manifest:{...graph.manifest,stageCatalog:[]}},
    {...graph,manifest:{...graph.manifest,localReliefSegment:{version:1}}},
    {...graph,manifest:{...graph.manifest,stageOrder:['lighting']}},
  ];
  for (const input of rejected) {
    const snapshot = JSON.stringify(input);
    assert.throws(() => parameterizeDefaultLocalRelief(input,options),
      `reject graph with stageOrder=${JSON.stringify(input?.manifest?.stageOrder)}`);
    assert.equal(JSON.stringify(input),snapshot);
  }
});
