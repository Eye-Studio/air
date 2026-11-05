import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { instrumentCharacterSpecularQueries,CHARACTER_QUERY_CHANNELS } from '../rhi/specular-character-counters.mjs';
const file=process.env.AIR_CHARACTER_SPECULAR_CAPTURE;
test('character counters reject source drift and invalid extent before instrumentation',()=>{
  assert.equal(CHARACTER_QUERY_CHANNELS.length,7);
  assert.throws(()=>instrumentCharacterSpecularQueries('x',{width:1,height:1,stageId:'specularLighting'}),/frame186/);
  for(const width of [0,-1,NaN,2**22])assert.throws(()=>instrumentCharacterSpecularQueries('',{width,height:1}),/extent/);
});
test('actual actor lighting transforms preserve original code except explicit count sites',{skip:!file},()=>{
  const bytes=readFileSync(file),hash=createHash('sha256').update(bytes).digest('hex');
  assert.ok(['7b042c189ce1a3f23de08eb65db8f40665eda849382920c22649ee2f6f6e04cf',
    '1fa2dd96acfa8af2ab63c49033f46f88ab248b2e872045329b30b4a060e4909d'].includes(hash));
  const c=decodeSpecularCapture(bytes);
  for(const stageId of ['specularLighting','specularSolarLighting']) {
    const original=c.manifest.stages.find(s=>s.id===stageId).code;
    const p=instrumentCharacterSpecularQueries(original,{width:788,height:559,stageId});
    assert.deepEqual(p.channels,[...CHARACTER_QUERY_CHANNELS]);assert.equal(p.wordsPerPixel,8);
    const from=p.code.indexOf(original.slice(0,70)),to=p.code.lastIndexOf('\n@compute');
    const recovered=p.code.slice(from,to).replace('fn airQueryOriginalMain(gid: vec3u) {','@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {')
      .replace(/\n\s*airQueryIncrement\([0-6]u\);/g,'').replace(' airQueryIncrement(4u);','');
    assert.equal(recovered,original);
    assert.throws(()=>instrumentCharacterSpecularQueries(original+'\n',{width:788,height:559,stageId}),/frame186/);
    const validator=process.env.AIR_WGSL_VALIDATOR;
    if(validator&&existsSync(validator)) {
      const r=spawnSync(validator,[],{input:p.code,encoding:'utf8',timeout:30000,windowsHide:true});
      assert.equal(r.status,0,r.stdout+r.stderr);
    }
  }
});
