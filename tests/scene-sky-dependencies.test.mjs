import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
const probe=`@group(1) @binding(11) var<storage,read_write> skyClosureOutput:array<vec4f>;
@compute @workgroup_size(1) fn skyClosureMain(){skyClosureOutput[0]=vec4f(getDiffuseSkyColorAt(vec3f(0.0),vec3f(0.0,1.0,0.0)),1.0);}`;
const source=(globalRelief,cloudTransport)=>selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray,'indirect',{
  maxSpheres:1,worldGeometry:true,orbitalGeometry:false,primaryWater:false,lineLighting:false,
  globalRelief,cloudTransport,pruneStageFunctions:false})+'\n'+probe,'skyClosureMain');

test('diffuse point-sky dependency closure is currently independent of cloud source capability',()=>{
  for(const relief of [false,true]){
    const clear=source(relief,false),cloudy=source(relief,true);
    // Pruning a longer cloud implementation leaves more blank lines only.
    const trimEmptyLines=code=>code.replace(/\n(?:[ \t]*\n)+/g,'\n\n');
    assert.equal(trimEmptyLines(clear),trimEmptyLines(cloudy));
    assert.match(clear,/fn integrateAtmosphereSegmentAt\(/);assert.match(clear,/fn opticalDepthToSun\(/);
    assert.doesNotMatch(clear,/fn (?:cloudDensity|integrateCloud|globalReliefNormal)\b/);
  }
});

test('relief-enabled point sky retains real distance queries and resident terrain visibility',()=>{
  const spherical=source(false,false),relief=source(true,false);
  assert.notEqual(spherical,relief);assert.doesNotMatch(spherical,/fn intersectGlobalReliefDistance\(/);
  assert.match(relief,/fn intersectGlobalReliefDistance\(/);assert.match(relief,/@group\(0\) @binding\(18\)/);
  for(const code of [spherical,relief]){
    assert.match(code,/fn intersectTerrainPatch\(/);assert.match(code,/@group\(0\) @binding\(16\)/);
    const integral=selector.functionRange(code,'integrateAtmosphereSegmentAt').text;
    assert.match(integral,/intersectGravityBody\(origin \+ localUp \* SURFACE_RAY_BIAS, rd\)/);
    assert.match(selector.functionRange(code,'opticalDepthToSun').text,/intersectGravityBody\(pos \+ up \* SURFACE_RAY_BIAS, sunDir\)/);
  }
});
