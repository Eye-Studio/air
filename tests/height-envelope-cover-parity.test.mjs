import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {heightEnvelopeQueryFixture} from '../tools/height-envelope-query-fixture.mjs';
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const e=loadRocketEvidence(new URL('../docs/evidence/height-envelope-cover-20261112/',import.meta.url),[]);
const fixture=heightEnvelopeQueryFixture(p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']));
const raw=e.blob(e.archive.cases.cover.files['probe/cover.bin']);
const words=new Uint32Array(Uint8Array.from(fixture.packet).buffer),floats=new Float32Array(words.buffer),grids=new Map();
for(const {base}of fixture.cases)if(!grids.has(base)){
  const width=words[base+2],height=words[base+3],offset=words[base+words[base+6]];
  grids.set(base,buildHeightEnvelope({data:floats.slice(base+offset,base+offset+width*height),width,height,periodicX:words[base+4]===1}));
}
test('CPU cover follows the already executed GPU cover topology without changing its FTZ policy',()=>{
  assert.equal(raw.length,fixture.cases.length*16);let normal=0,subnormal=0;
  fixture.cases.forEach((c,i)=>{
    if(c.invalid)return;
    const [x0,y0,x1,y1]=c.rect,cover=grids.get(c.base).queryCover({x0,y0,x1,y1});
    const lo=raw.readFloatLE(i*16),hi=raw.readFloatLE(i*16+4);
    assert.equal(raw.readFloatLE(i*16+8),2);
    assert.equal(cover.nodesVisited,raw.readFloatLE(i*16+12));
    if(c.subnormal){subnormal++;assert.ok(lo<=cover.min&&hi>=cover.max);}
    else{normal++;assert.deepEqual([cover.min,cover.max],[lo,hi]);}
  });
  assert.equal(normal,876);assert.equal(subnormal,146);
});
