import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {buildCurrentSolarCompileStage} from '../tools/current-solar-compile-stage.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildReliefVectorReadStage,validateReliefVectorAlias} from '../shaders/webgpu/relief-vector-read-candidate.mjs';
const h=await loadRayTransport('specular'),selector=h.window.EngineWgslModuleSelector;
const {stage}=await buildCurrentSolarCompileStage();
test('changes only PointVector and appends an explicit readonly alias layout',()=>{
  const candidate=buildReliefVectorReadStage(stage,selector);
  const before=selector.functionRange(stage.code,'globalReliefPointVector');
  const after=selector.functionRange(candidate.code,'globalReliefPointVector');
  const restored=candidate.code.slice(0,after.start)+before.text+candidate.code.slice(after.end);
  assert.equal(restored,stage.code+'\n@group(3) @binding(0) var<storage, read> globalReliefVectors: array<vec4f>;\n');
  assert.ok(after.text.endsWith(before.text.slice(before.text.indexOf('  return'))));
  assert.deepEqual(candidate.bindGroups.slice(0,3),stage.bindGroups);
  assert.throws(()=>buildReliefVectorReadStage(candidate,selector));
  assert.throws(()=>buildReliefVectorReadStage({...stage,code:stage.code.replace('globalRelief[offset + 3u]','globalRelief[offset + 2u]')},selector));
});
test('alias admission rejects different objects, ranges and partial vector tails',()=>{
  const buffer={},r={buffer,offset:16,size:64};validateReliefVectorAlias(r,{...r});
  for(const other of [{...r,buffer:{}},{...r,offset:0},{...r,size:60},{...r,size:80},{...r,size:undefined}]){
    assert.throws(()=>validateReliefVectorAlias(r,other));
  }
});
test('candidate full current Solar passes Naga',t=>{
  const exe=fileURLToPath(new URL('../native/target/debug/wgsl-validate'+(process.platform==='win32'?'.exe':''),import.meta.url));
  if(!existsSync(exe)){t.skip('Naga executable unavailable');return;}
  const r=spawnSync(exe,[],{input:buildReliefVectorReadStage(stage,selector).code,encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PASS Naga/);
});
