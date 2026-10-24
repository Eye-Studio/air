import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {waterWavePrepareSource as prepare,waterWaveResolveSource as resolve,createWaterWaveClearanceSource as query,
  WATER_WAVE_CHILD_BYTES,WATER_WAVE_RADIANCE_BYTES} from '../shaders/webgpu/water-wave-continuation.mjs';
import {createWaterReflectionEndpointResolveSource} from '../shaders/webgpu/water-reflection-endpoints.mjs';
import {waterDielectricInterfaceSource} from '../shaders/webgpu/water-dielectric-interface.mjs';
import {waterRadianceInterfaceSource} from '../engine/water/radiance-interface.mjs';

test('bounded material reuses canonical Fresnel/Snell and radiance IOR conversion',()=>{
  assert.equal(WATER_WAVE_CHILD_BYTES,128);assert.equal(WATER_WAVE_RADIANCE_BYTES,32);
  assert.ok(prepare.includes(waterDielectricInterfaceSource));assert.ok(resolve.includes(waterRadianceInterfaceSource));
  // Dawn rejects mixed logical operators without explicit grouping; Naga accepts them.
  assert.ok(prepare.includes('if(coefficient==0.0||(branch==1u&&!transmitted))'));
  assert.match(prepare,/if\(exiting\)\{return;\}/);assert.match(prepare,/frame.originToRender.w-h.hit.distance.y/);
  assert.match(prepare,/q.baryBox=vec4f\(h.hit.u,h.hit.v\)/);
  assert.match(resolve,/waterRadianceInterfaceMix\(reflection,transmission,r.weights.x,r.weights.y,false\)/);
  assert.ok(prepare.indexOf('requests[j]=WorldEndpointGpuRequest(vec4f(0.0)')<prepare.indexOf('let parent=parents[i]'));
});

for(const foldedSurface of [false,true])test(`child clearance folded=${foldedSurface}: full UV box, opaque endpoint and one-time Beer`,()=>{
  const source=query({foldedSurface});assert.equal((source.match(/var<storage/g)||[]).length,8);
  assert.match(source,/waterTriangleIntervalLaunch\(tri,q.baryBox,q.directionRange.xyz,q.spec.y==1u,distance,256u,2048u\)/);
  assert.match(source,/let outcome=endpoints\[at\+8u\].x/);assert.match(source,/if\(outcome!=1u\)/);
  assert.match(source,/any\(endpoints\[at\]!=bitcast<vec4u>\(q.origin\)\)/);
  assert.match(source,/if\(q.spec.y==0u\)\{rgb\*=exp\(-parameters.absorptionIor.xyz\*distance\);\}/);
  assert.equal((source.match(/rgb\*=exp/g)||[]).length,1);
  assert.doesNotMatch(source,/textureLoad|textureSample|originEpsilon|normalOffset/);
});

test('wave resolution never accepts unknown children or primary-screen radiance',()=>{
  assert.match(resolve,/r.clearance!=vec4u\(identity.xy,i\*2u\+1u,1u\)/);
  assert.match(resolve,/t.clearance!=vec4u\(identity.xy,i\*2u\+2u,1u\)/);
  const source=createWaterReflectionEndpointResolveSource({admission:true,waveContinuation:true});
  assert.match(source,/admission.w!=2u/);assert.match(source,/reflectionWaveRadiance\[slot\*2u\]!=vec4u\(identity,1u\)/);
  assert.match(source,/radiance=bitcast<vec4f>\(reflectionWaveRadiance\[input.slot\*2u\+1u\]\)/);
  assert.doesNotMatch(source,/opaqueColor|textureSample|singleProject/);
});

test('sky completion requires real background state, AIR side and bounded upward escape above accepted root',()=>{
  const source=query({foldedSurface:true,skyContinuation:true});
  assert.equal((source.match(/var<storage/g)||[]).length,8);
  assert.match(source,/let sky=outcome==7u&&q.spec.y==1u/);
  assert.match(source,/!\(direction.y>0.0\)/);
  assert.match(source,/occupiedClipExpand\(triangleNodes\[at\].hi.y,16u\)/);
  assert.match(source,/!\(end.y.lo>triangleNodes\[at\].hi.y\)/);
  assert.match(source,/range.hi>limit/);
  assert.match(source,/if\(sky\)\{distance=waveSkyEscapeDistance/);
  assert.match(source,/cascadeSupportContains\(origin,q.directionRange.xyz,distance\)/);
  assert.doesNotMatch(source,/textureLoad|textureSample/);
});

const validator=new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url);
for(const [name,source] of [['prepare',prepare],['resolve',resolve],['query',query()],['folded-query',query({foldedSurface:true})],
  ['sky-query',query({foldedSurface:true,skyContinuation:true})],
  ['parent-resolve',createWaterReflectionEndpointResolveSource({admission:true,waveContinuation:true})]]){
  test(`${name} actual Naga validation only`,{skip:existsSync(validator)?false:'Naga unavailable'},()=>{
    const r=spawnSync(fileURLToPath(validator),[],{input:source,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
  });
}
