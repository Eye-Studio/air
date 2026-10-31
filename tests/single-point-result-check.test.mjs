import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkSinglePointResults} from '../tools/candidates/single-point-result-check.mjs';
function fixture(){
 const f=new Float32Array(16);f[0]=10;f[7]=20;f[11]=1;
 const words=Array.from(new Uint32Array(f.buffer));words[15]=0x73747031;
 return {status:'PASS',errors:[],completionRecords:1,words};
}
test('requires exact geometry, valid header/completion and a height-discriminating control',()=>{
 const a=fixture(),b=fixture(),c=fixture();c.words[0]=0;
 assert.equal(checkSinglePointResults(a,b,c,1).positiveRoots,1);
 assert.throws(()=>checkSinglePointResults(a,b,b,1),/Non-discriminating/);
 for(const change of [r=>r.errors.push('error'),r=>r.completionRecords=0,r=>r.words.pop(),
  r=>r.words[11]=0,r=>r.words[12]=1,r=>r.words[15]=0,r=>r.words[0]=0x7fc00000]){
  const bad=fixture();change(bad);assert.throws(()=>checkSinglePointResults(a,bad,c,1));
 }
 const wrong=fixture();wrong.words[0]++;assert.throws(()=>checkSinglePointResults(a,wrong,c,1),/Geometry mismatch/);
 const miss=fixture();miss.words[7]=0;assert.throws(()=>checkSinglePointResults(miss,miss,c,1),/Non-discriminating/);
});
