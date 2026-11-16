import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {fuseDirectShadowQueryPhases} from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';

// Static wiring checks only: importing the CLI would start an actual GPU run.
const source=await readFile(new URL('../tools/direct-shadow-query-gpu.mjs',import.meta.url),'utf8');
const wrapper=await readFile(new URL('../tools/direct-local-query-bounded.mjs',import.meta.url),'utf8');

test('actual harness graph inputs produce E1/E9 lane schedules without ABI changes',async()=>{
  const h=await loadRayTransport('direct');
  for(const lineLighting of [false,true]){
    const base=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,
      globalRelief:false,orbitalGeometry:false,primaryWater:false,lineLighting,
      cloudTransport:false,pruneStageFunctions:false});
    const legacy=h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
    const candidate=fuseDirectShadowQueryPhases(legacy,h.window.EngineWgslModuleSelector);
    assert.equal(candidate.manifest.bytesPerPixel,240);
    const emitters=lineLighting?9:1;
    assert.equal(candidate.manifest.executionStageIds.filter(id=>id==='directShadowQuery').length,emitters);
    assert.equal(legacy.manifest.executionStageIds.filter(id=>id==='directShadowBody').length,2*emitters);
    for(const id of ['directShadowPrepare','directShadowReduce','directLighting']){
      const a=candidate.manifest.stageCatalog.find(s=>s.id===id);
      const b=legacy.manifest.stageCatalog.find(s=>s.id===id);
      assert.equal(candidate.files[a.file],legacy.files[b.file]);
    }
  }
});

test('fusion is explicit, legacy 240B and E1/E9 share the existing fixture',()=>{
  for(const variant of ['lit-fused','unlit-fused']){
    assert.ok(source.includes(`'${variant}'`));assert.ok(wrapper.includes(`'${variant}'`));
  }
  assert.ok(source.includes("const fused=variant==='lit-fused'||variant==='unlit-fused'"));
  assert.ok(source.includes('candidate=fused?fuseDirectShadowQueryPhases(unoptimized,h.window.EngineWgslModuleSelector)'));
  assert.ok(source.includes("lineLighting:variant.startsWith('lit')"));
  assert.ok(source.includes('globalRelief:false'));
  assert.ok(source.includes('syntheticPrimaryHits:true'));
  assert.ok(source.includes("id==='directShadowQuery'?5:"));
});

test('full scratch, identical poison and reference colors are checked',()=>{
  assert.ok(source.includes('if(fused)device.queue.writeBuffer(buffers[2],0,initial)'));
  assert.ok(source.includes("{graph:unoptimized,index:2,prefix:'legacy-'}"));
  assert.ok(source.includes('route.graph.manifest.executionStageIds.entries()'));
  assert.ok(source.includes('pipelines[route.prefix+selected]'));
  assert.ok(source.includes('k<buffers.length'));
  assert.ok(source.includes("assert.deepEqual(raw[1],raw[2],c.name+': full 240B scratch must be bit exact')"));
  assert.ok(source.includes('maxError<.00002'));
  assert.ok(source.includes("await save(c.name+'-legacy.bin',raw[2])"));
});

test('omission controls are excluded explicitly, invalid controls remain symmetric',()=>{
  assert.ok(source.includes('cases[i].omitBody||cases[i].omitCharacter||cases[i].omitFirstBody'));
  assert.ok(source.includes("excludedControls:['missing-second-body','missing-character','missing-first-body']"));
  assert.ok(source.includes("codes['legacy-invalidCount']=codes.invalidCount"));
  assert.ok(source.includes("codes['legacy-invalidState']=codes.invalidState"));
  for(const name of ['missing-producer','invalid-count','invalid-state','no-lights','mode-0.5'])assert.ok(source.includes(`name:'${name}'`));
});

test('nonvacuous final lanes and body/BVH color effects are mandatory',()=>{
  assert.ok(source.includes('!c.omitPrepare&&!c.invalidCount&&!c.invalidState'));
  assert.ok(source.includes('i*stride+80+lane*32+12'));
  for(const name of ['scratchBlockedWitnesses','scratchClearWitnesses','bodyWitnessChannels','bvhWitnessChannels'])
    assert.ok(source.includes(`assert.ok(report.${name}>0`));
  assert.ok(source.includes("name:'triangle-bvh-disabled'"));
  assert.ok(source.includes('frame[98]=c.noCharacter?0:c.bvh?-1:1'));
});
