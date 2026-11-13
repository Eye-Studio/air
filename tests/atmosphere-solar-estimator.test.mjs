import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createAtmosphereSolarEstimatorWGSL as build} from '../shaders/webgpu/atmosphere-solar-estimator.mjs';
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const runtime=h.manifest.createRuntimeRaySourceProvider(h.ray);
const source=h.manifest.buildRayPassWGSL(runtime,'atmosphere',{
  maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
const generated=()=>build(source,selector);
test('append-only helper leaves every original function/source byte unchanged',()=>{
  const out=generated();assert.equal(out.slice(0,source.length),source);
  for(const name of ['integrateAtmosphereSegment','opticalDepthToSun','integrateAtmosphereToResolvedSurface','applyProEffectsAtmos'])
    assert.equal(selector.functionRange(out,name).text,selector.functionRange(source,name).text);
  assert.doesNotMatch(out.slice(source.length),/@group|@binding|@compute/);
});
test('selected pre-update state is captured in cheap loop; sole guarded query is after loop',()=>{
  const helper=selector.functionRange(generated(),'integrateAtmosphereSolarStratum').text;
  const begin=helper.indexOf('  for (var i'),end=helper.indexOf('\n  var odSun',begin);
  const loop=helper.slice(begin,end),after=helper.slice(end);
  assert.match(loop,/i < 12; i = i \+ 1/);assert.match(loop,/u32\(i\) == solarStratum/);
  assert.ok(loop.indexOf('selectedTransView = transView;')<loop.indexOf('transView = transView * segmentTransmittance;'));
  assert.match(loop,/selectedPosition = samplePos/);assert.match(loop,/selectedSegmentScatter = segmentScatter/);
  assert.doesNotMatch(loop,/opticalDepthToSun|intersectGravityBody/);
  assert.equal((after.match(/opticalDepthToSun\(/g)||[]).length,1);
  assert.match(after,/if \(solarIrradiance\(u.sunDirIntensity.w\) > 0.0\)/);
  assert.match(after,/if \(odSun >= 0.0\)/);assert.match(after,/scatter = contribution \* 12.0/);
  assert.doesNotMatch(helper,/traceBody|integrateAtmosphereSegment\(|solarStratum\s*%|clamp\(solarStratum/);
});
test('invalid phase returns explicit identity before any integral work',()=>{
  const helper=selector.functionRange(generated(),'integrateAtmosphereSolarStratum').text;
  assert.match(helper,/if \(solarStratum >= 12u\) \{ return AtmosphereSolarEstimate\(AtmosphereTransport\(vec3f\(0.0\), vec3f\(1.0\)\), false\); \}/);
  assert.ok(helper.indexOf('solarStratum >= 12u')<helper.indexOf('u.atmosphereParams.z'));
});
test('canonical core, optical drift, wrong policy and collisions fail closed',()=>{
  for(const candidate of [source.replace('let stepLen = path / 12.0;','let stepLen = path / 11.0;'),
    source.replace('let blocked = intersectGravityBody','let blocked = otherGravityBody'),
    source.replace('return exp(-h / scaleHeight);','return exp(-h / (scaleHeight * 2.0));'),
    source.replace('var odSun = -1.0;','var odSun = 0.0;'),
    source+'\nstruct AtmosphereSolarEstimate { x:f32, }',generated()])assert.throws(()=>build(candidate,selector));
  assert.throws(()=>build(source,{}));
  assert.throws(()=>build(h.manifest.buildRayPassWGSL(h.ray,'atmosphere',{maxSpheres:32}),selector));
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('coordinator optional Naga: actual source closure with estimator entry',{skip:!existsSync(validator)},()=>{
  const code=selector.selectStageModuleSource(generated()+`
@group(3) @binding(0) var<storage,read_write> qaEstimate:array<vec4f>;
@compute @workgroup_size(1) fn qaEstimatorMain(@builtin(global_invocation_id) gid:vec3u){
 let result=integrateAtmosphereSolarStratum(vec3f(1.0,0.0,0.0),1000.0,gid.x);
 qaEstimate[0]=vec4f(result.value.scatter,select(0.0,1.0,result.phaseValid));
 qaEstimate[1]=vec4f(result.value.transmission,0.0);
}`,'qaEstimatorMain');
  const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
