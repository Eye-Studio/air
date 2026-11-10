import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
test('isolated native export uses the same unique shared catalog and separate repeated execution',()=>{
 const out=mkdtempSync(join(tmpdir(),'air-shadow-query-export-'));
 try{
  const run=spawnSync(process.execPath,['native/tools/assemble-shaders.mjs','--out-dir',out],
   {env:{...process.env,AIR_LOCAL_SHADOW_QUERIES:'1'},windowsHide:true,encoding:'utf8',timeout:60000});
  assert.equal(run.status,0,run.stderr);
  const profiles=JSON.parse(readFileSync(join(out,'ray-native-profiles.json'),'utf8'));
  for(const profile of profiles.profiles){
   const graph=profile.graphs.find(g=>g.id==='direct');
   if(profile.params.primaryWater===false){
    assert.equal(graph.bytesPerPixel,240);assert.equal(graph.stages.length,9);
    assert.equal(new Set(graph.stages.map(s=>s.id)).size,9);
    const order=graph.manifest.executionStageIds;
    assert.equal(order.length,profile.params.lineLighting===false?10:50);
    assert.ok(order.every(id=>graph.stages.some(s=>s.id===id)));
    for(const stage of graph.stages)assert.match(readFileSync(join(out,stage.file),'utf8'),/struct DirectShadowSample/);
   }else{assert.equal(graph.manifest.executionStageIds,undefined);assert.equal(graph.stages.length,5);}
  }
 }finally{assert.match(relative(tmpdir(),out),/^air-shadow-query-export-[^/\\]+$/);rmSync(out,{recursive:true,force:true});}
});
test('query-only export cannot overwrite ordinary generated bank; malformed flag rejects',()=>{
 for(const [value,args,message]of [['1',[],/isolated --out-dir/],['yes',[],/Strict AIR_LOCAL/],
  ['1',['--out-dir','native/shaders/generated'],/cannot replace the ordinary/]]){
  const run=spawnSync(process.execPath,['native/tools/assemble-shaders.mjs',...args],
   {env:{...process.env,AIR_LOCAL_SHADOW_QUERIES:value},windowsHide:true,encoding:'utf8',timeout:10000});
  assert.notEqual(run.status,0);assert.match(run.stderr,message);
 }
});
