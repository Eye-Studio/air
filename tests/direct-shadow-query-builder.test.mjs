import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
const h = await loadRayTransport('direct');
const params = { maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
  globalRelief:true,lineLighting:true,cloudTransport:false,pruneStageFunctions:false };
const base = h.manifest.buildDirectTransportWGSL(h.ray, params);
const create = h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport;
const graph = create(base);
const fn = (file, name) => h.builder.functionRange(graph.files[file], name).text;

test('staged local queries reuse five32B lanes in240B pixels without changing tile bindings', () => {
  assert.equal(graph.manifest.bytesPerPixel, 240);
  assert.deepEqual(graph.manifest.tileABI, base.manifest.tileABI);
  assert.equal(graph.manifest.shadowQueries.emitters, 9);
  assert.equal(graph.manifest.shadowQueries.samplesOffset, 80);
  assert.equal(graph.manifest.layouts.DirectCompactPixel.stride,240);
  assert.deepEqual(Array.from(graph.manifest.layouts.DirectCompactPixel.members,m=>m.offset),[0,12,16,20,24,28,32,68,80]);
  assert.equal(Object.keys(graph.files).length, 9);
  assert.equal(graph.manifest.executionStageIds.length, 50);
  const ids = graph.manifest.executionStageIds;
  assert.equal(ids[0], 'directPrepare');
  assert.deepEqual(Array.from(ids.slice(1,6)), ['directShadowPrepare','directShadowBody','directShadowCharacter','directShadowBody','directShadowReduce']);
  assert.deepEqual(Array.from(ids.slice(-4)), ['directLighting','directSolarVisibility','directSolarLighting','directCompose']);
  assert.equal(graph.manifest.stageCatalog.filter(s=>s.workgroupsZ===5).length, 2);
  assert.equal(base.manifest.bytesPerPixel, 16);
  assert.doesNotMatch(base.files['direct-lighting.wgsl'], /DirectShadowSample/);
});

test('query kernels retain exact canonical body and posed-character functions once outside emitter loops', () => {
  for(const [file,name] of [['direct-shadow-body.wgsl','intersectGravityBody'],['direct-shadow-character.wgsl','characterShadowBlocked']]) {
    assert.equal(fn(file,name), h.builder.functionRange(base.files['direct-lighting.wgsl'],name).text);
    const main = fn(file,'directMain');
    assert.doesNotMatch(main, /for\s*\(/);
    assert.equal(main.split(name+'(').length, 2);
  }
  for(const file of ['direct-shadow-prepare.wgsl','direct-shadow-reduce.wgsl','direct-lighting.wgsl'])
    assert.doesNotMatch(graph.files[file], /fn (intersectGravityBody|characterShadowBlocked)\(/);
});

test('ordered states preserve headlamp character-before-body and sampled-line body-before-character', () => {
  assert.match(fn('direct-shadow-body.wgsl','directMain'), /sample.state != 2u/);
  assert.match(fn('direct-shadow-body.wgsl','directMain'), /select\(3u, 4u, directStageRecords\[recordIndex\].emitter == 0u\)/);
  assert.match(fn('direct-shadow-character.wgsl','directMain'), /select\(4u, 2u, directStageRecords\[recordIndex\].emitter == 0u\)/);
  assert.match(fn('direct-shadow-reduce.wgsl','directMain'), /state != 1u.*queryError = 1u/);
  assert.match(fn('direct-lighting.wgsl','directMain'), /emitter != 9u.*queryError != 0u/);
  assert.match(fn('direct-shadow-prepare.wgsl','directMain'), /samples\[i\] = DirectShadowSample\(\)/);
  assert.match(fn('direct-shadow-reduce.wgsl','directMain'), /preparedEmitter != emitter \+ 1u \|\| count > 5u/);
  assert.match(fn('direct-shadow-reduce.wgsl','directMain'), /preparedEmitter = 0u/);
});

test('local color and solar math remain canonical except consuming precomputed visibility', () => {
  assert.equal(fn('direct-lighting.wgsl','shadeLocalInternal'),h.builder.functionRange(base.files['direct-lighting.wgsl'],'shadeLocalInternal').text);
  for(const name of ['shadeSolarVisibility','shadeSolarInternal']) {
    const file = name==='shadeSolarVisibility'?'direct-solar-visibility.wgsl':'direct-solar-lighting.wgsl';
    assert.equal(fn(file,name), h.builder.functionRange(base.files[file],name).text);
  }
  assert.match(fn('direct-lighting.wgsl','lineLightIrradiance'), /visibility\[directShadowLight \+ 1u\]/);
  assert.doesNotMatch(fn('direct-lighting.wgsl','lineLightIrradiance'), /lineLightSampleVisibility/);
});

test('unlit graph streams only headlamp; repeated/water/aperture/malformed graphs reject', () => {
  const unlit = create(h.manifest.buildDirectTransportWGSL(h.ray,{...params,lineLighting:false}));
  assert.equal(unlit.manifest.shadowQueries.emitters, 1);
  assert.equal(unlit.manifest.executionStageIds.length, 10);
  assert.throws(()=>create(graph));
  assert.throws(()=>create({...base,manifest:{...base.manifest,primaryWater:true}}));
  assert.throws(()=>create({...base,manifest:{...base.manifest,apertureSampleABI:{}}}));
  const broken = structuredClone(base);
  const primitive=h.builder.functionRange(broken.files['direct-lighting.wgsl'],'headlampShadowBlocked').text;
  broken.files['direct-lighting.wgsl']=broken.files['direct-lighting.wgsl'].replace(primitive,
    primitive.replace('distToLight - 0.02)) { return true; }','distToLight - 0.03)) { return true; }'));
  assert.throws(()=>create(broken),/primitive boundary/);
});
