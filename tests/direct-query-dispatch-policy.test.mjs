import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const h=await loadRayTransport('direct'),api=h.window.EngineDirectQueryComposer;
const make=lineLighting=>api.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,{
  maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false,globalRelief:true,
  orbitalGeometry:false,proPrimarySkyMiss:true,lineLighting}));
const plain=v=>JSON.parse(JSON.stringify(v));

test('shared query policy preserves exact headlamp, line and Sun sample boundaries',()=>{
  for(const lineLighting of [false,true]){
    const graph=make(lineLighting),before=JSON.stringify(graph),rules=api.getQueryDispatchRules(graph.manifest);
    assert.equal(rules.uniformIndex,14);assert.equal(rules.rounding,'f32');
    for(const [mode,head,line,sun]of [[-10,1,1,1],[0,1,1,1],[.499,1,1,1],[.5,4,1,10],
      [1.5,4,1,10],[1.5001,4,3,10],[2,4,3,10],[2.4999,4,3,10],[2.5,1,3,1],[2.5001,1,5,1],[3,1,5,1]]){
      const depths=api.resolveQueryDispatchDepths(rules,mode);
      assert.equal(depths.length,lineLighting?59:19);let emitter=-1;
      for(const [i,id]of graph.manifest.executionStageIds.entries()){
        if(id==='directShadowPrepare')emitter++;
        const stage=graph.manifest.stageCatalog.find(s=>s.id===id);
        const expected=['directShadowBody','directShadowCharacter'].includes(id)?emitter===0?head:line
          :['directSunShadowBody','directSunShadowCharacter'].includes(id)?sun:stage.workgroupsZ??1;
        assert.equal(depths[i],expected,`${mode}/${id}/${emitter}`);
        assert.ok(depths[i]<= (stage.workgroupsZ??1));
      }
    }
    assert.equal(JSON.stringify(graph),before);assert.ok(Object.isFrozen(rules));
    assert.ok(rules.intervals.every(r=>Object.isFrozen(r)&&Object.isFrozen(r.depths)));
  }
});

test('mode is rounded to uploaded F32; invalid or unknown input retains full dispatch',()=>{
  const rules=api.getQueryDispatchRules(make(true).manifest);
  assert.deepEqual(api.resolveQueryDispatchDepths(rules,2.50000001),api.resolveQueryDispatchDepths(rules,2.5));
  for(const mode of [undefined,null,NaN,Infinity,-Infinity,1e99,'2',{}])assert.equal(api.resolveQueryDispatchDepths(rules,mode),null);
  assert.equal(api.resolveQueryDispatchDepths(null,2),null);
  assert.equal(api.getQueryDispatchRules({}),null);
});

test('changed emitter, stage and catalog contracts cannot silently truncate pending rays',()=>{
  const manifest=make(true).manifest;
  for(const mutate of [m=>m.shadowQueries.emitters=2,m=>m.executionStageIds.pop(),
    m=>m.stageCatalog[0].workgroupsZ=2,m=>m.directionalQueries.version=2]){
    const bad=plain(manifest);mutate(bad);assert.throws(()=>api.getQueryDispatchRules(bad),/Direct dispatch/);
  }
});

test('ordinary host forwards the uploaded F32 mode to Direct only',async()=>{
  const host=await readFile(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const targets=await readFile(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
  assert.match(host,/directShadowMode:\s*uniformData\[14\]/);
  assert.match(targets,/currentViewSlot,\s*\{shadowMode:proPassOptions\.directShadowMode,sourceDemand:proPassOptions\.directSourceDemand\}/);
});
