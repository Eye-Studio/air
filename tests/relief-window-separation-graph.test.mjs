import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {hoistDirectWindowSeparation} from '../tools/helpers/relief-window-separation-graph.mjs';
test('full ordinary Direct graph preserves manifest ABI and input immutability',async()=>{
  const h=await loadRayTransport('direct');
  const graph=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,
    globalRelief:true,lineLighting:false,primaryWater:false,proPrimarySkyMiss:true,
    reliefDirectionalBounds:true,solarParentDirectionalBounds:true});
  const before=JSON.stringify(graph);
  const changed=hoistDirectWindowSeparation(graph,h.window.EngineWgslModuleSelector);
  assert.equal(JSON.stringify(graph),before);
  const {windowSeparationHoist,...manifest}=changed.manifest;
  assert.equal(windowSeparationHoist,true);assert.deepEqual(manifest,structuredClone(graph.manifest));
  assert.deepEqual(Object.keys(changed.files),Object.keys(graph.files));
  assert.ok(Object.values(changed.files).some(s=>s.includes('fn airWindowSeparation(')));
  assert.throws(()=>hoistDirectWindowSeparation(changed,h.window.EngineWgslModuleSelector));
});
