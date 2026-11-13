import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createHeadlampSourceDevice} from '../tools/helpers/headlamp-source-device.mjs';
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
test('source interceptor preserves actual device descriptors and ignores unrelated modules',async()=>{
  const saved=[],descriptors=[],layout={};
  const raw={createShaderModule:d=>{descriptors.push(d);return d;},createPipelineLayout:d=>d};
  const owner=createHeadlampSourceDevice({selector:()=>selector,save:async(name)=>saved.push(name),mode:'analytic'});
  const device=owner.wrap(raw),other={code:'fn unrelated() {}',label:'other'};
  assert.equal(device.createShaderModule(other),other);assert.equal(device.createPipelineLayout(layout),layout);
  const graph=h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),{
    maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
  const desc={code:graph.files['direct-lighting.wgsl'],label:'actual-local',compilationHints:[]};
  device.createShaderModule(desc);await owner.flush();assert.equal(saved.length,2);assert.equal(owner.rows.length,1);
  assert.equal(descriptors.at(-1).compilationHints,desc.compilationHints);assert.equal(descriptors.at(-1).label,desc.label);
  assert.doesNotMatch(selector.functionRange(descriptors.at(-1).code,'headlampShadow').text,/u\.flags0\.z/);
  assert.throws(()=>device.createShaderModule(desc),/immutable/);
});
