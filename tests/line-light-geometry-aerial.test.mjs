import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';

test('aerial field remains byte-identical because its atmosphere input never contained emitter geometry',async()=>{
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const params={maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false,
    globalRelief:true,lineLighting:true,lineLightGeometry:false,primarySkyDeferred:false,pruneStageFunctions:false};
  const source=h.manifest.buildRayPassWGSL(ray,'atmosphere',params);
  const baseline=h.manifest.buildRayPassWGSL(ray,'atmosphere',{...params,lineLightGeometry:true});
  assert.equal(source,baseline);
  assert.doesNotMatch(source,/\bfn\s+traceSceneResult\s*\(/);
  const result=h.window.EngineAerialField.build(source);
  const original=h.window.EngineAerialField.build(baseline);
  assert.equal(result.producer,original.producer);assert.equal(result.resolve,original.resolve);
  const range=h.window.EngineWgslModuleSelector.functionRange;
  for(const part of ['producer','resolve']){
    assert.equal(range(result[part],'integrateAtmosphereSegment').text,range(source,'integrateAtmosphereSegment').text);
  }
  assert.throws(()=>h.window.EngineAerialField.build(source.replace('let stepLen = path / 12.0;','let stepLen = path / 11.0;')),/canonical/);
});
