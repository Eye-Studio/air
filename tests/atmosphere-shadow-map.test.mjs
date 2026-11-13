import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {withAtmosphereShadowMap,atmosphereShadowMapEntries} from '../shaders/webgpu/atmosphere-shadow-map.mjs';
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const source=h.manifest.buildRayPassWGSL(ray,'atmosphere',{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
test('mapped finite segment preserves original sky/solar functions and view extinction',()=>{
  const out=withAtmosphereShadowMap(source,selector),fn=n=>selector.functionRange(out,n).text;
  for(const n of ['opticalDepthToSun','integrateAtmosphereSegment','integrateAtmosphereToResolvedSurface'])
    assert.equal(fn(n),selector.functionRange(source,n).text);
  assert.match(fn('integrateAtmosphereSegmentWithShadowMap'),/\* mappedSun.y/);
  assert.match(fn('integrateAtmosphereSegmentWithShadowMap'),/transView = transView \* segmentTransmittance/);
  assert.match(fn('atmosphereMappedSunSample'),/coverage.x<0.5.*opticalDepthToSun/);
  assert.equal(atmosphereShadowMapEntries()[0].buffer.minBindingSize,144);
  assert.throws(()=>withAtmosphereShadowMap(out,selector),/Fresh/);
  assert.throws(()=>withAtmosphereShadowMap(source,selector,{group:0}),/unused/);
});
const validator='native/target/debug/wgsl-validate.exe';
test('optional mapped atmospheric module validates through Naga',{skip:!existsSync(validator)},()=>{
  const code=selector.selectStageModuleSource(withAtmosphereShadowMap(source,selector),'atmosphereMain');
  const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
