import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const h = await loadRayTransport('specular');
const api = h.window.EngineSpecularShadowQueryBuilder;
const build = options => h.manifest.buildSpecularTransportWGSL(h.ray, { maxSpheres: 32, primaryWater: false, ...options });
const base = build(), snapshot = JSON.stringify(base);
const candidate = api.createSpecularShadowQueryTransport(base);
const files = candidate.files;
const fn = (code, name) => h.builder.functionRange(code, name).text;
const copy = value => JSON.parse(JSON.stringify(value));

const validator=process.env.AIR_WGSL_VALIDATOR;
test('Naga validates all seven generated candidate modules', {skip:!validator||!existsSync(validator)},()=>{
  for(const [file,code] of Object.entries(files)){
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.equal(result.status,0,file+' '+result.stdout+' '+result.stderr);
  }
});

test('actual lexical loader registers a pure default-off candidate without changing normal graphs', () => {
  assert.ok(api);
  assert.equal(JSON.stringify(base), snapshot);
  assert.equal(JSON.stringify(build()), snapshot);
  assert.equal(candidate.manifest.shadowQueries.defaultEnabled, false);
  assert.equal(candidate.manifest.diagnosticOnly, true);
  assert.equal(h.manifest.buildSpecularTransportWGSL(h.ray, { maxSpheres: 32 }).manifest.bytesPerPixel, 1024);
});

test('448-byte ABI appends only nine masks and five lane results; base and leaf remain unchanged', () => {
  const abi = candidate.manifest;
  assert.equal(abi.bytesPerPixel, 448);
  const layout = abi.layouts.SpecularCompactPixel;
  assert.equal(layout.stride, 448);
  assert.equal(layout.alignment, 16);
  assert.deepEqual(copy(layout.members.slice(0, 6)), copy(base.manifest.layouts.SpecularCompactPixel.members));
  assert.deepEqual(copy(layout.members.slice(6).map(({ name, offset, size }) => ({ name, offset, size }))), [
    { name: 'blockedMasks', offset: 384, size: 36 }, { name: 'queryLanes', offset: 420, size: 20 }]);
  for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf']) {
    assert.deepEqual(copy(abi.layouts[name]), copy(base.manifest.layouts[name]));
  }
  for (const code of Object.values(files)) {
    assert.doesNotMatch(code, /@group\([3-9]\)/);
    assert.match(code, /blockedMasks: array<f32, 9>/);
  }
  for (const row of abi.memoryExamples) assert.equal(row.bytes, row.width * row.height * 448);
});

test('seven unique pipelines schedule one query/reduce pair per bounded emitter', () => {
  const stages = api.executionStages(candidate), catalog = api.getStageCatalog();
  assert.equal(catalog.length, 7);
  assert.equal(stages.length, 23);
  assert.equal(stages.filter(s => s.id === 'specularShadowQuery').length, 9);
  assert.equal(catalog.find(s => s.id === 'specularShadowQuery').workgroupsZ, 5);
  assert.equal(catalog.find(s => s.id === 'specularShadowReduce').workgroupsZ, 1);
  assert.deepEqual(Object.keys(files), copy(catalog.map(s => s.file)));
  assert.throws(() => api.executionStages({ manifest: { ...candidate.manifest, executionStageIds: ['bad'] } }));
  const noLines = api.createSpecularShadowQueryTransport(build({ lineLighting: false }));
  assert.equal(noLines.manifest.shadowQueries.emitters, 1);
  assert.equal(api.executionStages(noLines).length, 7);
});

test('local lighting loses heavy query closures while query retains real terrain and character geometry', () => {
  const local = files['specular-lighting.wgsl'], query = files['specular-shadow-query.wgsl'];
  assert.doesNotMatch(local, /\b(?:intersectGravityBody|characterShadowBlocked|characterShadowHitDistance)\s*\(/);
  assert.match(query, /fn intersectGravityBody\(/);
  assert.match(query, /fn characterShadowBlocked\(/);
  assert.match(query, /fn specularQueryRay\(/);
  assert.doesNotMatch(query, /fn (?:intersectBox|shadeLocalInternal|specularLightLeaf)\(/);
  assert.doesNotMatch(fn(query, 'headlampShadowBlocked'), /sphereCount|boxCount|intersectSphere/);
  assert.equal(fn(local, 'shadeLocalInternal'), fn(base.files['specular-lighting.wgsl'], 'shadeLocalInternal'));
  assert.equal(fn(local, 'lineLightIrradiance'), fn(base.files['specular-lighting.wgsl'], 'lineLightIrradiance'));
  for (const name of ['headlampSphereVisibilityAnalytic', 'headlampBoxVisibilityAnalytic',
    'sphereLineLightVisibilityAnalytic', 'boxLineLightVisibilityAnalytic']) {
    assert.equal(fn(local, name), fn(base.files['specular-lighting.wgsl'], name));
  }
  assert.equal(fn(local, 'headlampShadow').replace('  if (specularCachedBlocked(0u)) { return 0.0; }',
    `  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return 0.0; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }`), fn(base.files['specular-lighting.wgsl'], 'headlampShadow'));
});

test('canonical sampling, reflection guards, spot/facing guards, near-light slots and policy distinction survive', () => {
  const q = files['specular-shadow-query.wgsl'], local = files['specular-lighting.wgsl'];
  for (const marker of ['let sampleCount = 4;', 'u.flags0.z < 0.5', 'u.flags0.z < 2.5',
    'u.flags0.z > 2.5', 'u.flags0.z > 1.5', 'ba * 0.18', 'ba * 0.50', 'ba * 0.82',
    'let t0 = 0.05;', 'let t1 = 0.25;', 'let t2 = 0.50;', 'let t3 = 0.75;', 'let t4 = 0.95;',
    'let ds = diskSample(i);', 'normalize(ds) * sqrt(length(ds))',
    'leaf.hit.isGravityBody > 0.5 || leaf.useApprox > 0.5', '!(leaf.useShaded > 0.5)',
    'pDiff > 0.0001 && spot > 0.0', 'leaf.hit.emission > 0.001']) assert.ok(q.includes(marker), marker);
  assert.equal(fn(q, 'shadowRayOrigin'), fn(base.files['specular-lighting.wgsl'], 'shadowRayOrigin'));
  assert.match(fn(q, 'characterBlocksLineLight'), /specularQueryRay\(ro, dir, distToLight, 2u\)/);
  assert.match(fn(q, 'lineLightSampleVisibility'), /specularQueryRay\(ro, dir, distToLight, 1u\)/);
  for (const name of ['lineLightSampleVisibility', 'characterBlocksLineLight']) {
    assert.match(fn(q, name), /distToLight <= 0.04\) \{ specularQuerySample \+= 1u; return 1.0;/);
    const f = fn(local, name);
    assert.ok(f.indexOf('specularCachedSample += 1u;') < f.indexOf('distToLight <= 0.04'));
  }
  const blocked = fn(local, 'headlampShadowBlocked');
  assert.ok(blocked.indexOf('specularCachedSample += 1u;') < blocked.indexOf('return true;'));
  for (const name of ['headlampShadowBlocked', 'headlampShadow']) {
    assert.match(fn(q, name), /specularQueryRay\(ro, lightDir, distToLight, 0u\)/);
  }
});

test('planner only records the selected lane; one shared tail evaluates after either emitter branch', () => {
  for (const lineLighting of [true, false]) {
    const q = api.createSpecularShadowQueryTransport(build({ lineLighting })).files['specular-shadow-query.wgsl'];
    assert.equal(fn(q, 'specularQueryRay'), `fn specularQueryRay(ro:vec3f, dir:vec3f, distance:f32, kind:u32)->bool {
  let sample = specularQuerySample;
  specularQuerySample += 1u;
  if (sample != specularQueryLane) { return false; }
  specularQueryOrigin = ro;
  specularQueryDirection = dir;
  specularQueryDistance = distance;
  specularQueryKind = kind;
  specularQueryActive = true;
  return false;
}`);
    for (const name of ['specularQueryRay', 'headlampShadow', 'headlampShadowBlocked',
      ...(lineLighting ? ['lineLightIrradiance', 'lineLightSampleVisibility', 'characterBlocksLineLight'] : [])]) {
      assert.doesNotMatch(fn(q, name), /\b(?:specularEvaluateQuery|characterShadowBlocked|intersectGravityBody)\s*\(/);
    }
    const main = fn(q, 'specularMain');
    assert.equal(main.match(/specularEvaluateQuery\(\)/g)?.length, 1);
    assert.equal(q.match(/specularEvaluateQuery\(\)/g)?.length, 2); // Declaration and shared tail only.
    assert.ok(main.indexOf('specularQueryActive = false;') < main.indexOf('specularShadowEmitterCount()'));
    assert.ok(main.indexOf('queryLanes[gid.z] = 0.0;') < main.indexOf('.isSpecular < 0.5'));
    const plannerEnd = lineLighting ? 'mainShadows);\n    }\n  }' : 'headlampShadow(pos, leaf.hit.normal); }\n    }\n  }';
    assert.ok(main.includes(plannerEnd + '\n  specularEvaluateQuery();\n  specularStageRecords[recordIndex].queryLanes[gid.z] = specularQueryBlocked;'));
    assert.equal(fn(q, 'specularEvaluateQuery'), `fn specularEvaluateQuery() {
  if (!specularQueryActive) { return; }
  let ro = specularQueryOrigin;
  let dir = specularQueryDirection;
  let distance = specularQueryDistance;
  let kind = specularQueryKind;
  var blocked = false;
  let characterPhase = select(1u, 0u, kind == 0u);
  for (var phase = 0u; phase < 2u; phase++) {
    if (phase == characterPhase) {
      blocked = characterShadowBlocked(ro, dir, distance - 0.02);
    } else if (kind != 2u) {
      let tP = intersectGravityBody(ro, dir);
      blocked = tP > 0.015 && tP < distance - 0.02;
    }
    if (blocked) { break; }
  }
  specularQueryBlocked = select(0.0, 1.0, blocked);
}`);
  }
});

test('actual generated emitter helper follows exact global/reflection/intensity thresholds and empty slot indexing', () => {
  const text = fn(files['specular-lighting.wgsl'], 'specularShadowEmitterCount');
  // Evaluate this small scalar WGSL subset as JS, retaining the packed-f32 intensity threshold.
  const body = text.slice(text.indexOf('{') + 1, -1).replace(/(\d+)u\b/g, '$1')
    .replace(/0\.001/g, 'Math.fround(0.001)').replace(/u32\(/g, 'Math.trunc(');
  const evaluate = new Function('u', 'lineLightCount', body);
  const count = (lines, intensity, global = 1, reflection = 1) => evaluate({
    flags0: { y: global }, flags1: { z: reflection }, playerLightPosIntensity: { w: intensity },
  }, () => lines);
  const threshold = Math.fround(0.001);
  assert.equal(count(0, threshold), 0);
  assert.equal(count(0, Math.fround(threshold + 1e-9)), 1);
  assert.equal(count(0, 0), 0);
  for (let lines = 1; lines <= 8; lines++) {
    assert.equal(count(lines, 0), 1 + lines);
    assert.equal(count(lines, 10), 1 + lines);
    assert.equal(count(lines, 10, 0.4999), 0);
    assert.equal(count(lines, 10, 1, 0.4999), 0);
    assert.equal(count(lines, 10, 0.5, 0.5), 1 + lines);
  }
});

test('ownership initializes only consumed scratch, packs exact numeric masks, and checks actual completion', () => {
  const prep = fn(files['specular-prepare.wgsl'], 'specularMain');
  assert.match(prep, /\.pad = 0.0/);
  assert.doesNotMatch(prep, /blockedMasks|queryLanes/);
  const q = fn(files['specular-shadow-query.wgsl'], 'specularMain');
  assert.ok(q.indexOf('queryLanes[gid.z] = 0.0') < q.indexOf('.isSpecular < 0.5'));
  assert.doesNotMatch(q, /blockedMasks\[.*\] =|\.pad =|\.leaf\.color =/);
  const reduce = fn(files['specular-shadow-reduce.wgsl'], 'specularMain');
  assert.match(reduce, /lane < 5u/);
  assert.match(reduce, /mask \|= 1u << lane/);
  assert.match(reduce, /blockedMasks\[emitter\] = f32\(mask\)/);
  assert.match(reduce, /\.pad = f32\(emitter \+ 1u\)/);
  assert.match(files['specular-lighting.wgsl'], /\.pad != f32\(specularShadowEmitterCount\(\)\)/);
  for (let mask = 0; mask < 32; mask++) assert.equal(Math.fround(mask), mask);
  for (const code of [files['specular-shadow-query.wgsl'], files['specular-shadow-reduce.wgsl'], files['specular-lighting.wgsl']]) {
    assert.match(code, /u.flags0.y < 0.5 \|\| u.flags1.z < 0.5/);
    assert.match(code, /count == 0u && u.playerLightPosIntensity.w <= 0.001/);
    assert.match(code, /return 1u \+ count/);
    assert.match(code, /arrayLength\(&specularStageRecords\)/);
  }
});

test('solar and compose are unchanged except appended storage declaration', () => {
  const strip = code => code.replace(/struct SpecularCompactPixel\s*\{[^}]*\}/, 'RECORD').replace(/\s+/g, ' ');
  for (const file of ['specular-solar-lighting.wgsl', 'specular-compose.wgsl', 'specular-expand.wgsl']) {
    assert.equal(strip(files[file]), strip(base.files[file]));
  }
});

test('water, repeat transform, layout/source drift and invalid options reject', () => {
  for (const bad of [undefined, {}, candidate, build({ primaryWater: true }),
    { ...base, manifest: { ...base.manifest, bytesPerPixel: 400 } }]) {
    assert.throws(() => api.createSpecularShadowQueryTransport(bad));
  }
  for (const value of [null, 0, 1, 'true']) assert.throws(() => api.createSpecularShadowQueryTransport(base, { activeEmitters: value }), /boolean/);
  const staticGraph = api.createSpecularShadowQueryTransport(base, { activeEmitters: false });
  assert.match(staticGraph.files['specular-lighting.wgsl'], /fn specularShadowEmitterCount\(\) -> u32 \{\s*return 9u;/);
  for (const [before, after] of [['let sampleCount = 4;', 'let sampleCount = 3;'],
    ['let pLight = pDiff', 'let pLight = 2.0 * pDiff'], ['leaf.useApprox > 0.5', 'leaf.useApprox > 0.7']]) {
    const bad = copy(base);
    bad.files['specular-lighting.wgsl'] = bad.files['specular-lighting.wgsl'].replace(before, after);
    assert.throws(() => api.createSpecularShadowQueryTransport(bad), /drift/);
  }
  for (const target of ['leaf', 'record']) {
    const bad = copy(base), file = 'specular-lighting.wgsl';
    const before = target === 'leaf' ? fn(bad.files[file], 'specularLightLeaf')
      : bad.files[file].match(/struct SpecularCompactPixel\s*\{[^}]*\}/)[0];
    const after = target === 'leaf' ? before.replace('leaf.hit.t < 0.0', 'leaf.hit.t < 1.0')
      : before.replace('base: SpecularStageBase', 'base: SpecularContinuationLeaf');
    bad.files[file] = bad.files[file].replace(before, after);
    assert.throws(() => api.createSpecularShadowQueryTransport(bad), /drift/);
  }
});
