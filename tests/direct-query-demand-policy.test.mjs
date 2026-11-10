import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const h=await loadRayTransport('direct'),api=h.window.EngineDirectQueryComposer;
const make=lineLighting=>api.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,{
  maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false,globalRelief:true,
  orbitalGeometry:false,proPrimarySkyMiss:true,lineLighting}));

test('inactive source mask drops only its three query occurrences and retains completion and lighting',()=>{
  for(const lineLighting of [false,true]){
    const graph=make(lineLighting),before=JSON.stringify(graph),rules=api.getQueryDemandRules(graph.manifest);
    assert.deepEqual(Array.from(rules.optionalStageIds),['directShadowBody','directShadowCharacter']);
    for(const headlampIntensity of [0,Math.fround(.001),4])for(const lineCount of [0,1,3,8]){
      const mask=api.resolveQueryDispatchMask(rules,{headlampIntensity,lineCount});let emitter=-1,omitted=0;
      for(const [i,id]of graph.manifest.executionStageIds.entries()){
        if(id==='directShadowPrepare')emitter++;
        const query=rules.optionalStageIds.includes(id);
        const inactive=emitter===0?headlampIntensity<=Math.fround(.001):emitter>lineCount;
        const active=mask?.[i]??true;
        assert.equal(active,!(query&&inactive),`${id}/${emitter}/${headlampIntensity}/${lineCount}`);
        if(!active)omitted++;
      }
      assert.equal(omitted,3*((headlampIntensity<=Math.fround(.001)?1:0)+(lineLighting?8-lineCount:0)));
    }
    assert.equal(JSON.stringify(graph),before);assert.ok(Object.isFrozen(rules.sourceByOccurrence));
  }
});

test('F32 threshold/count rounding and unknown source state are conservative',()=>{
  const rules=api.getQueryDemandRules(make(true).manifest);
  for(const demand of [undefined,null,1,{}, {headlampIntensity:NaN,lineCount:NaN},
    {headlampIntensity:Infinity,lineCount:9},{headlampIntensity:4,lineCount:3.49},
    {headlampIntensity:'0',lineCount:'0'},{headlampIntensity:4,lineCount:-1}])
    assert.equal(api.resolveQueryDispatchMask(rules,demand),null);
  assert.deepEqual(api.resolveQueryDispatchMask(rules,{headlampIntensity:.00100000001,lineCount:3.00000001}),
    api.resolveQueryDispatchMask(rules,{headlampIntensity:Math.fround(.001),lineCount:3}));
  assert.equal(api.getQueryDemandRules({}),null);
  const partial=api.resolveQueryDispatchMask(rules,{headlampIntensity:0,lineCount:NaN});
  assert.equal(partial.filter(v=>!v).length,3);assert.ok(Object.isFrozen(partial));
});

test('policy indices and thresholds match actual producer guards and uploaded host packet',async()=>{
  const producer=await readFile(new URL('../shaders/webgpu/ray-direct-shadow-query-builder.js',import.meta.url),'utf8');
  const header=await readFile(new URL('../shaders/webgpu/ray-header.js',import.meta.url),'utf8');
  const host=await readFile(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  assert.match(producer,/if \(!\(u\.playerLightPosIntensity\.w > 0\.001\)\) \{ return; \}/);
  assert.match(producer,/if \(lightIndex >= u32\(lineLightCount\(\)\)\) \{ return; \}/);
  assert.match(header,/fn lineLightCount\(\) -> i32 \{ return i32\(u\.characterParams\.z \+ 0\.5\); \}/);
  assert.match(host,/directSourceDemand:\s*\{headlampIntensity:uniformData\[35\],lineCount:uniformData\[90\]\}/);
});
