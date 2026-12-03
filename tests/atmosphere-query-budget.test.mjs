import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildAtmosphereQueryBudgetFixture} from '../tools/atmosphere-query-budget-gpu.mjs';
const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const source=h.manifest.buildRayPassWGSL(ray,'atmosphere',{maxSpheres:32,worldGeometry:true,
  globalRelief:true,primaryWater:false,cloudTransport:false});
const build=h.window.EngineAtmosphereQueryBudget.build;
test('primary miss budget changes only the sky scattering call',()=>{
  const graph=h.manifest.buildDirectTransportWGSL(ray,{maxSpheres:32,worldGeometry:true,
    globalRelief:true,primaryWater:false,proPrimarySkyMiss:true});
  const input=graph.files['direct-prepare.wgsl'];
  const original=h.builder.functionRange(input,'getPrimarySkyColorFromProMiss').text;
  const out=build(input,1e-4,{primaryMiss:true});
  const expected=original.replace('integrateAtmosphereSegment(rd, bodyBlockRay, false)',
    'integrateAtmosphereSegmentBounded(rd, bodyBlockRay, false, vec3f(1.00000000e-4))');
  assert.notEqual(expected,original);
  assert.equal(h.builder.functionRange(out,'getPrimarySkyColorFromProMiss').text,expected);
  assert.ok(out.startsWith(input.replace(original,expected)));
  assert.equal(build(input,0,{primaryMiss:true}),input);
  assert.throws(()=>build(source,1e-4,{primaryMiss:true}));
});
test('shared Direct graph applies the QA budget only to eligible Prepare modules',()=>{
  const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,proPrimarySkyMiss:true};
  const graph=p=>h.manifest.buildDirectTransportWGSL(ray,p);
  const control=graph(params), selected=graph({...params,primarySkyBudgetQA:true});
  assert.deepEqual(selected.manifest,control.manifest);
  assert.deepEqual(Object.keys(selected.files).filter(file=>selected.files[file]!==control.files[file]),
    ['direct-prepare.wgsl']);
  assert.match(selected.files['direct-prepare.wgsl'],/fn integrateAtmosphereSegmentBounded\(/);
  for(const opt of [{globalRelief:false},{primaryWater:true},{cloudTransport:true},
    {proPrimarySkyMiss:false},{primarySkyDeferred:true}]) {
    assert.deepEqual(graph({...params,...opt,primarySkyBudgetQA:true}).files,graph({...params,...opt}).files);
  }
});
test('default is exact; opt-in changes only finite primary call and adds no bindings or density budget changes',()=>{
  assert.equal(build(source,0),source);
  const out=build(source,1e-4),fn=n=>h.builder.functionRange(out,n).text;
  for(const n of ['opticalDepthToSun','integrateAtmosphereSegment','integrateAtmosphereToResolvedSurface'])
    assert.equal(fn(n),h.builder.functionRange(source,n).text);
  assert.match(fn('applyProEffectsAtmos'),/integrateAtmosphereSegmentBounded\(rd, hit1.t, false,/);
  assert.match(fn('applyProEffectsAtmos'),/atmosphereVolumeToSurface\(rd, atmosphereDist\)/);
  assert.match(fn('integrateAtmosphereSegmentBounded'),/var remainingBudget = vec3u\(0u\)/);
  assert.match(fn('integrateAtmosphereSegmentBounded'),/ceil\(potential \* 4294967296\.0\)/);
  assert.match(fn('integrateAtmosphereSegmentBounded'),/solarIrradiance\(u.sunDirIntensity.w\) > 0.0/);
  assert.match(fn('integrateAtmosphereSegmentBounded'),/transView = transView \* segmentTransmittance/);
  assert.doesNotMatch(fn('opticalDepthToSunUnoccluded'),/intersectGravityBody\(/);
  assert.deepEqual([...out.matchAll(/@group\(\d+\)\s*@binding\(\d+\)/g)].map(m=>m[0]),
    [...source.matchAll(/@group\(\d+\)\s*@binding\(\d+\)/g)].map(m=>m[0]));
});
test('all-elevation finite QA preserves original admission above unit exposure',()=>{
  const normal=build(source,1e-4);
  const qa=build(source,1e-4,{finiteAllElevationsQA:true});
  const range=(text,name)=>h.builder.functionRange(text,name).text;
  assert.equal(range(qa,'integrateAtmosphereSegmentBounded'),range(normal,'integrateAtmosphereSegmentBounded'));
  const apply=range(qa,'applyProEffectsAtmos');
  assert.match(apply,/integrateAtmosphereSegmentBounded\(rd, hit1.t, false,/);
  const extraAdmission='(u.flags2.y >= 0.0 && u.flags2.y <= 1.0) || ';
  assert.ok(apply.includes(extraAdmission));
  assert.equal(apply.replace(extraAdmission,''),range(normal,'applyProEffectsAtmos'));
  assert.equal(qa.replace(apply,range(normal,'applyProEffectsAtmos')),normal);
});
test('numeric positive and loss-control fixture modules validate before GPU execution',{skip:!process.env.AIR_WGSL_VALIDATOR},async()=>{
  const f=await buildAtmosphereQueryBudgetFixture();
  for(const code of [f.source,f.mutant]){
    const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:code,encoding:'utf8',timeout:30000});
    assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));
  }
});
test('invalid budgets, changed query/arithmetic and double transform fail closed',()=>{
  for(const b of [-1,NaN,Infinity,1.01e-4,'0'])assert.throws(()=>build(source,b));
  assert.throws(()=>build(build(source,1e-4),1e-4));
  assert.throws(()=>build(source.replace('up * SURFACE_RAY_BIAS','up * 0.0'),1e-4));
  assert.throws(()=>build(source.replace('transView * transSun * segmentScatter','transSun * transView * segmentScatter'),1e-4));
});
test('actual default and bounded modules validate in Naga without a new GPU ABI',{skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
  for(const code of [source,build(source,1e-4)]){
    const selected=h.window.EngineWgslModuleSelector.selectStageModuleSource(code,'atmosphereMain');
    const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:selected,encoding:'utf8',timeout:30000});
    assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));
  }
});
