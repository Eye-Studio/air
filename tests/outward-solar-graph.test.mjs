import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applySolarOutwardComponentsGraph, registerReliefOutwardComponents } from '../shaders/webgpu/relief-outward-components.mjs';
const h=await loadRayTransport('specular'),file='specular-solar-lighting.wgsl';
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false};

test('full and single-point compositions alter only the Solar file and retain exact source-specific pins',()=>{
  for(const capability of ['full','single-point-v3'])for(const pruneStageFunctions of [true,false]){
    const graph=h.manifest.buildSpecularTransportWGSL(h.ray,{...params,reliefSourceCapability:capability,pruneStageFunctions});
    const before=JSON.stringify(graph),changed=applySolarOutwardComponentsGraph(graph,h.builder.functionRange,{capability});
    assert.equal(changed.manifest,graph.manifest);assert.deepEqual(Object.keys(changed.files),Object.keys(graph.files));
    for(const name of Object.keys(graph.files))if(name!==file)assert.equal(changed.files[name],graph.files[name]);
    assert.match(changed.files[file],/reliefOutwardComponentsMiss/);
    assert.equal(JSON.stringify(graph),before);
    const code=h.window.EngineWgslModuleSelector.selectStageModuleSource(changed.files[file],'specularMain');
    assert.match(code,/frame.anchor.w!=R/);
    assert.throws(()=>applySolarOutwardComponentsGraph(graph,h.builder.functionRange,{capability:capability==='full'?'single-point-v3':'full'}),/drift/);
  }
});

test('outward registration is explicit, immutable and rejects conflicts/unsupported cohorts',()=>{
  const target={};registerReliefOutwardComponents(target);assert.ok(Object.isFrozen(target.EngineReliefOutwardComponents));
  assert.doesNotThrow(()=>registerReliefOutwardComponents(target));
  assert.throws(()=>registerReliefOutwardComponents({EngineReliefOutwardComponents:{}}),/Conflicting/);
  const graph=h.manifest.buildSpecularTransportWGSL(h.ray,params);
  for(const capability of ['overview-v1','parent-fine-v1','point-pair-v3-v4',undefined]){
    if(capability!==undefined)assert.throws(()=>applySolarOutwardComponentsGraph(graph,h.builder.functionRange,{capability}),/capability/);
  }
});
