import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createFrameUniformReadProjection} from '../engine/render/frame-uniform-read-projection.mjs';

const options={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
  lineLighting:true,globalRelief:true,cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'};
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';

test('dry source removes unreachable water graph without changing default/wet factory output',async()=>{
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  assert.equal(ray.createRayWaterWGSL(),ray.createRayWaterWGSL({enabled:true}));
  const source=(id,dryWaterSource)=>h.manifest.buildRayPassWGSL(ray,id,{...options,dryWaterSource});
  for(const id of ['trace','atmosphere']){
    assert.equal(h.manifest.buildRayPassWGSL(ray,id,options),source(id,false));
    assert.match(source(id,false),/fn waterWaveSample\(/);
    assert.doesNotMatch(source(id,true),/fn waterWaveSample\(|fn queryWaterSurface\(/);
    assert.ok(source(id,true).length<source(id,false).length);
  }
  const selector=h.window.EngineWgslModuleSelector;
  assert.doesNotMatch(selector.functionRange(source('trace',true),'traceSceneResult').text,/intersectWaterSurface|isWater =/);
  assert.match(selector.functionRange(source('atmosphere',true),'waterContains').text,/return false/);
  assert.throws(()=>h.manifest.buildRayPassWGSL(ray,'trace',{...options,dryWaterSource:true,primaryWater:true}),/primaryWater=false/);
  assert.throws(()=>h.manifest.buildRayPassWGSL(ray,'trace',{...options,dryWaterSource:1}),/boolean/);
});

test('actual dependency union keeps coverage and time when reachable, excluding unused tick/exposure only for dry source',async()=>{
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  for(const dryWaterSource of [false,true]){
    const stages=[['trace','traceMain'],['atmosphere','atmosphereMain']].map(([id,root])=>({
      source:h.manifest.buildRayPassWGSL(ray,id,{...options,dryWaterSource}),roots:[root]}));
    const p=createFrameUniformReadProjection(stages,h.window.EngineWgslModuleSelector);
    assert.equal(p.wordCount,124);assert.equal(p.words.includes(3),!dryWaterSource);
    assert.equal(p.words.includes(107),true);assert.equal(p.words.includes(119),true);
    if(dryWaterSource){assert.equal(p.words.includes(21),false);assert.equal(p.words.includes(123),false);}
    for(const word of [0,1,4,5,6,7,40,41,42,43,46,47,48,56,57,58,72,73,74])assert.ok(p.words.includes(word));
  }
});

test('dry primary/atmosphere stages pass actual Naga validation',{skip:!existsSync(validator)},async()=>{
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  for(const id of ['trace','atmosphere']){
    const source=h.manifest.buildRayPassWGSL(ray,id,{...options,dryWaterSource:true});
    const result=spawnSync(validator,[],{input:source,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
  }
});
