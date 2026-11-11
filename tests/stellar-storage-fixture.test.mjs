import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {half,halfRTZ,halfNeighbors,halfNearestUp,decodeHalf,cpuReferences,selectedFixture,seedWGSL,stageWGSL,WIDTH} from '../tools/helpers/stellar-storage-fixture.mjs';
import {authenticateHalf} from '../tools/analyze-stellar-storage.mjs';

test('binary16 representability is distinct from explicit FTZ',()=>{
  assert.equal(half(2**-24),2**-24);
  assert.equal(half(2**-25),0);
  assert.equal(half(3*2**-25),2*2**-24);
  assert.equal(half(2**-14,true),2**-14);
  assert.equal(half(2.31e-5,true),0);
  assert.ok(half(2.31e-5)>0);
  assert.throws(()=>half(NaN));
});
test('RTZ preserves subnormals and differs from RNE without widening tolerances',()=>{
  const q=2**-24;
  assert.equal(halfRTZ(1.75*q),q);assert.equal(half(1.75*q),2*q);
  assert.equal(halfRTZ(1.75*q,true),0);
  assert.equal(halfRTZ(2**-14,true),2**-14);
  assert.equal(halfRTZ(1+1.75*2**-10),1+2**-10);
  assert.deepEqual(halfNeighbors(1.75*q),[q,2*q]);
  assert.deepEqual(halfNeighbors(q),[q]);
  assert.equal(halfNearestUp(2.5*q),3*q);assert.equal(half(2.5*q),2*q);
  for(const value of [-1,NaN,Infinity,65505])assert.throws(()=>halfRTZ(value));
});
test('raw binary16 authentication rejects corruption independently of summary reports',()=>{
  const bytes=Buffer.alloc(WIDTH*8),expanded=Array(WIDTH*4).fill(0);
  bytes.writeUInt16LE(1,0);expanded[0]=2**-24;
  assert.equal(decodeHalf(1),2**-24);assert.equal(decodeHalf(0x3c00),1);
  assert.deepEqual(authenticateHalf(bytes,expanded),expanded);
  expanded[0]=0;assert.throws(()=>authenticateHalf(bytes,expanded));
  bytes.writeUInt16LE(0x7c00,0);assert.throws(()=>authenticateHalf(bytes,expanded));
});
test('RTZ and mixed filter references are explicit, original RNE/FTZ remain unchanged',()=>{
  const q=2**-24,raw=Array.from({length:WIDTH*4},(_,i)=>i%4===3?1:Math.floor(i/4)%2?0:10.75*q);
  const rtz=cpuReferences(raw,160,false,'rtz'),mixed=cpuReferences(raw,160,false,'rtz','nearest-up');
  assert.equal(rtz.stored[0],10*q);assert.equal(rtz.filtered[0],7*q);assert.equal(mixed.filtered[0],8*q);
  assert.equal(cpuReferences(raw,160).stored[0],11*q);
  assert.equal(cpuReferences(raw,160,true).stored[0],0);
  assert.throws(()=>cpuReferences(raw,1,false,'unknown'));
});
test('multi-stage CPU references include filtering, exposure and star-free controls',()=>{
  const raw=Array.from({length:WIDTH*4},(_,i)=>i%4===3?1:Math.floor(i/4)%2?0:2e-5);
  const normal=cpuReferences(raw,160),ftz=cpuReferences(raw,160,true);
  assert.equal(normal.filtered[0],half(.75*half(2e-5)));
  assert.ok(normal.display[0]>0);
  assert.equal(ftz.display[0],0);
  assert.ok(normal.filtered[4]>0,'linear filtering intentionally spreads into adjacent blank control');
  assert.equal(normal.stored[4],0);
  assert.equal(normal.filtered.at(-4),0,'clamped final blank stays black');
});
test('selected runtime source and fixture preserve actual radiometric and display functions',async()=>{
  const fixture=await selectedFixture(resolve('.'));
  assert.equal(fixture.revision,'radiometric-v2');
  assert.match(fixture.stars,/return stars \* STAR_RADIANCE_SCALE;/);
  assert.match(fixture.display,/0.4545/);
  assert.equal(Object.keys(fixture.hashes).length,9);
  assert.match(seedWGSL(fixture),/starHash\(vec3f\(cell,3.1\)\)>=0.996/);
  assert.match(seedWGSL(fixture),/color=getStarField\(rd\)/);
  assert.doesNotMatch(seedWGSL(fixture),/\bvar target\b/);
  for(const mode of ['copy','filter','expose','read'])assert.doesNotMatch(stageWGSL(mode),/\bvar target\b/);
  assert.match(stageWGSL('filter'),/textureSampleLevel/);
  assert.match(stageWGSL('expose','',160),/160.0/);
});
test('all exported stellar storage stages type-check before GPU execution',{skip:!process.env.AIR_WGSL_VALIDATOR},async()=>{
  const fixture=await selectedFixture(resolve('.'));
  const sources=[seedWGSL(fixture),stageWGSL('copy'),stageWGSL('filter'),stageWGSL('read'),
    stageWGSL('read',fixture.display),stageWGSL('expose','',1),stageWGSL('expose','',160)];
  for(const source of sources){
    const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:source,encoding:'utf8',timeout:30000});
    assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));
  }
});
