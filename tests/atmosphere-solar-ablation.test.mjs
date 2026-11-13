import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildAtmosphereSolarAblation as build} from '../tools/helpers/atmosphere-solar-ablation.mjs';
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
  maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});

test('visibility ablation retains optical density and ordered view integration',()=>{
  const r=build(source,selector,{mode:'visibility-bypass'});
  assert.equal(r.diagnosticOnly,true);assert.equal(r.qualityPreserving,false);
  const optical=selector.functionRange(r.code,'opticalDepthToSun').text;
  assert.doesNotMatch(optical,/intersectGravityBody\(/);
  assert.match(optical,/i < 4/);assert.match(optical,/atmosphereDensity\(samplePos, scaleHeight\)/);
  for(const name of ['integrateAtmosphereSegment','atmosphereDensity','atmosphereMain'])
    assert.equal(selector.functionRange(r.code,name).text,selector.functionRange(source,name).text);
});

test('unit solar transmission removes only the optical helper body',()=>{
  const r=build(source,selector,{mode:'unit-solar-transmission'});
  assert.match(selector.functionRange(r.code,'opticalDepthToSun').text,/\{\s*return 0\.0;\s*\}$/);
  assert.equal(selector.functionRange(r.code,'integrateAtmosphereSegment').text,
    selector.functionRange(source,'integrateAtmosphereSegment').text);
  assert.throws(()=>build(source,selector));
  assert.throws(()=>build(source.replace('let stepLen = path / 12.0;','let stepLen = path / 2.0;'),selector,{mode:'visibility-bypass'}));
});

const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('both diagnostic closures validate through Naga',{skip:!existsSync(validator)},()=>{
  for(const mode of ['visibility-bypass','unit-solar-transmission']){
    const code=selector.selectStageModuleSource(build(source,selector,{mode}).code,'atmosphereMain');
    const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
  }
});
