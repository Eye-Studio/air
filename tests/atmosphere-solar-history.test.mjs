import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
import {buildAtmosphereShadowMapFixture} from '../tools/helpers/atmosphere-shadow-map-fixture.mjs';
import {withAtmosphereSolarHistory} from '../shaders/webgpu/atmosphere-solar-history.mjs';

async function fixture(){
  const base=await buildAtmosphereShadowMapFixture({runtimeInputs:true});
  const scope=vm.createContext({window:{}});
  for(const name of ['wgsl-module-selector','ray-effects-atmos-entry'])
    vm.runInContext(readFileSync(new URL('../shaders/webgpu/'+name+'.js',import.meta.url),'utf8'),scope);
  const selector=scope.window.EngineWgslModuleSelector;
  const entry=scope.window.EngineShaderChunks.webgpuRay.createRayEffectsAtmosEntryWGSL();
  const stubs=`
@group(1) @binding(0) var gbufHit0:texture_2d<f32>;
@group(1) @binding(1) var fxTemp:texture_storage_2d<rgba16float,read>;
@group(1) @binding(2) var fxColor:texture_storage_2d<rgba16float,write>;
fn proPixelCoord(gid:vec3u)->vec2i{return vec2i(gid.xy);}
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f{return vec2f(pixel)/vec2f(dims);}
fn loadPrimaryHit(pixel:vec2i)->Hit{return Hit(1000.0,0.0,0.0,vec3f(0.0,1.0,0.0),vec3f(1.0));}
fn proCameraRay(uv:vec2f,jitter:vec2f,seed:f32)->vec3f{return vec3f(1.0,0.0,0.0);}
fn waterContains(pos:vec3f)->bool{return false;}
`;
  return {source:base.stageSource+stubs+entry,selector};
}

test('finite history variant retains canonical functions and actual entry composition',async()=>{
  const {source,selector}=await fixture(),code=withAtmosphereSolarHistory(source,selector);
  for(const name of ['integrateAtmosphereSegment','opticalDepthToSun','applyProEffectsAtmos','integrateClouds'])
    assert.equal(selector.functionRange(code,name).text,selector.functionRange(source,name).text);
  const apply=selector.functionRange(code,'applySolarHistoryEffectsAtmos').text;
  assert.match(apply,/if \(primarySegmentResolved\)/);
  assert.match(apply,/integrateAtmosphereSolarHistory\(rd, hit1.t, solarPixelIndex\)/);
  assert.match(apply,/atmosphereVolumeToSurface\(rd, atmosphereDist\)/);
  assert.match(apply,/color \* atmosphereLayer.transmission \+ atmosphereLayer.scatter/);
  const extinction=selector.functionRange(code,'integrateAtmosphereSolarExtinction').text;
  assert.doesNotMatch(extinction,/opticalDepthToSun|intersectGravityBody\(|traceBody/);
  assert.match(extinction,/transView = transView \* segmentTransmittance/);
  assert.match(code,/return warmup.value;/);
  const warmup=selector.functionRange(code,'integrateAtmosphereSolarWarmup').text;
  assert.match(warmup,/scatter = scatter \+ contribution/);
  assert.match(warmup,/selected=contribution\*12.0/);
  assert.equal((warmup.match(/opticalDepthToSun\(/g)||[]).length,1);
  assert.doesNotMatch(warmup,/integrateAtmosphereSolarStratum|intersectGravityBody\(|traceBody/);
  assert.match(code,/if\(checked.complete\)/);
  const entry=selector.functionRange(code,'atmosphereMain').text;
  assert.match(entry,/solarHistoryStore\(solarPixelIndex,SolarCycleState/);
  assert.match(entry,/if \(!waterContains\(uCamPos\(\)\)\)/);
});

test('source drift and resource collisions reject rather than silently change policy',async()=>{
  const {source,selector}=await fixture();
  assert.throws(()=>withAtmosphereSolarHistory(source,selector,{group:4}),/group/);
  assert.throws(()=>withAtmosphereSolarHistory('@group(2) '+source,selector),/unused/);
  assert.throws(()=>withAtmosphereSolarHistory(source.replace('var color = staged.rgb;','var color = vec3f(0.0);'),selector),/drift/);
  assert.throws(()=>withAtmosphereSolarHistory(withAtmosphereSolarHistory(source,selector),selector),/unused/);
});

const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('actual primary entry plus RGB atmosphere history compiles with Naga',{skip:!existsSync(validator)},async()=>{
  const {source,selector}=await fixture();
  for(const packed of [false,true]){
    const code=selector.selectStageModuleSource(withAtmosphereSolarHistory(source,selector,{packed}),'atmosphereMain');
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
  }
});
