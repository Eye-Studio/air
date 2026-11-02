import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {analyzeSpecularDepthCost} from '../tools/analyze-specular-depth-cost.mjs';
const directory=new URL('../docs/evidence/specular-depth-2026-11-02/',import.meta.url);
const read=n=>JSON.parse(readFileSync(new URL(n,directory),'utf8'));
function fixture(){
  const names=['original-before','candidate','original-after'];
  return [names.map(n=>read('cost-'+n+'.json')),names.map(n=>read('cost-'+n+'-source.json')),
    ['control','candidate'].map(n=>read(n+'-eight-fields.json'))];
}
test('actual exact eight-field triad passes the declared nonregression gate',()=>{
  const r=analyzeSpecularDepthCost(...fixture());assert.equal(r.accepted,true);
  assert.equal(r.gpu[1].median,38.600704);assert.ok(r.comparisons.every(c=>c.medianChangePercent<0));
});
test('does not hide a regression against either surrounding control',()=>{
  for(const index of [0,2]){const f=fixture();f[0][index].snapshot.gpuFrame.median=30;
    assert.equal(analyzeSpecularDepthCost(...f).accepted,false);}
});
test('partial, instrumented, mixed-source or incorrect field observations reject',()=>{
  for(const mutate of [f=>{f[0][1].frames=239;},f=>{f[1][1].sourceFrames.comparison=1;},
    f=>{f[1][1].sourceFrames.fallback=1;},f=>{f[1][1].mode='full';},
    f=>{f[1][1].sources[0].candidateSHA256='other';},f=>{f[2][1].fields[0].name='primary';},
    f=>{f[2][1].differences=1;},f=>{f[0][1].snapshot.gpuPassTruncated=true;}]) {
    const f=fixture();mutate(f);assert.throws(()=>analyzeSpecularDepthCost(...f));
  }
});
