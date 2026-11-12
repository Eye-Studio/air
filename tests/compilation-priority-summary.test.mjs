import test from 'node:test';
import assert from 'node:assert/strict';
import {compilationPrioritySummary} from '../tools/compilation-priority-summary.mjs';
function fixture(reflectionStart=50){return [['post-main',0,10],['post-tiles',10,30],['blit-main',30,40],['pro-specular-prepare',reflectionStart,80]].flatMap(([label,startMs,endMs],id)=>{const b={id,kind:'createComputePipelineAsync',label:'',stages:[{module:{label}}],startMs};return[b,{...b,endMs,status:'resolved'}];});}
test('reports actual ordering and overlap without inferring compiler speed',()=>{
  const good=compilationPrioritySummary(fixture());assert.equal(good.mandatoryBeforeReflection,true);assert.equal(good.overlaps.length,0);
  const bad=compilationPrioritySummary(fixture(20));assert.equal(bad.mandatoryBeforeReflection,false);assert.equal(bad.overlaps.length,2);
});
test('missing, duplicated, mutated or reversed intervals cannot prove priority',()=>{
  for(const change of [e=>e.pop(),e=>e.push(e[0]),e=>{e[1].label='changed';},e=>{e[1].endMs=-1;}]){const e=fixture();change(e);assert.throws(()=>compilationPrioritySummary(e));}
});
test('unlabelled staged reflection modules are matched through pipeline entry and source hash',()=>{
  const e=fixture();for(const row of e.filter(r=>r.id===3)){row.stages=[{entryPoint:'specularMain',module:{label:'',sha256:'reflection-source'}}];}
  const b={id:4,kind:'createShaderModule',label:'',sha256:'reflection-source',startMs:45};e.push(b,{...b,endMs:46,status:'resolved'});
  const result=compilationPrioritySummary(e);assert.equal(result.reflectionStartMs,45);assert.equal(result.mandatoryBeforeReflection,true);
});
