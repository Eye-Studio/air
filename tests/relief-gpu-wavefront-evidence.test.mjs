import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {reliefSplitSources} from '../tools/relief-split-source.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {createHash} from 'node:crypto';
const readArchive=path=>JSON.parse(gunzipSync(readFileSync(new URL(path,import.meta.url))));
const archive=readArchive('../docs/evidence/relief-gpu-wavefront-20261112.json.gz'),original=readArchive('../docs/evidence/relief-explicit-latitude-20261112.json.gz');
const read=n=>Buffer.from(archive.files[n],'base64'),expected=JSON.parse(Buffer.from(original.files['adaptive-final.json'],'base64'));
function check(read){
  const report=JSON.parse(read('report.json'));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,17);
  for(let sample=0;sample<5;sample++){
    const b=read('actual-'+sample+'.bin'),epoch=7+sample;assert.equal(b.length,32*32+64+273*16);let evaluated=273,empty=false;
    for(let round=0;round<32;round++){
      const at=round*32,count=b.readUInt32LE(at);assert.equal(b.readUInt32LE(at+4),epoch);assert.equal(b.readUInt32LE(at+8),0);assert.equal(b.readUInt32LE(at+12),0);
      assert.equal(b.readUInt32LE(at+16),Math.ceil(count/64));assert.ok(count<=65536);if(empty)assert.equal(count,0);if(!count)empty=true;evaluated+=count;
    }
    assert.ok(empty);assert.equal(evaluated,12077);
    for(let ray=0;ray<273;ray++){
      const at=32*32+64+ray*16,q=b.readUInt32LE(at),leaves=b.readUInt32LE(at+4);assert.equal(q,expected[ray].queries);assert.equal(leaves,expected[ray].leaves.length);
      assert.equal(q,2*leaves-1);assert.equal(b.readUInt32LE(at+8),0);assert.equal(b.readUInt32LE(at+12),epoch);
    }
    const ticks=read('ticks-'+sample+'.bin');assert.equal(ticks.length,16);assert.ok(ticks.readBigUInt64LE(8)>=ticks.readBigUInt64LE(0));assert.equal(Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6,report.samples[sample].gpuMs);
  }
}
test('actual GPU-generated queues complete five epochs with exact per-ray reference counts',()=>{
  assert.equal(createHash('sha256').update(readFileSync(new URL('../docs/evidence/relief-gpu-wavefront-20261112.json.gz',import.meta.url))).digest('hex'),'c3c154478abeeb412270fab1cfaf1a438e69da6e8bffe3fef572a50501b335b5');check(read);
});
test('stale epoch, missing completion and invalid indirect size reject',()=>{
  for(const offset of [4,8,16,32*32+64+12]){const b=read('actual-4.bin');b.writeUInt32LE(12345,offset);assert.throws(()=>check(n=>n==='actual-4.bin'?b:read(n)));}
});
test('all four field stages guard GPU active count and match compiled archive',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),canonical=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const sources=reliefSplitSources(canonical,selector,{explicitLatitude:true,atanReserve:true,queueGuard:true});
  for(const key of ['radial','point','parent','compose']){assert.ok(sources[key].includes('i>=splitQueueControl[0]'));assert.equal(sources[key],read(key+'.wgsl').toString());}
});
