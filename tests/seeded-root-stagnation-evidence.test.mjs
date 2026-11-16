import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/seeded-root-stagnation-20261116.zip',import.meta.url));
assert.equal(sha(zip),'91f450c16efdd795e27c8ae267be72bfa4058f190714bc094206712e7ecceb51');
const files=unzipSync(zip),manifest=JSON.parse(Buffer.from(files['manifest.json'])),parents=new Map();
for(const {name,sha256} of manifest.parents){
  assert.match(name,/^[a-z0-9-]+\.zip$/);
  const bytes=readFileSync(new URL('../docs/evidence/'+name,import.meta.url));
  assert.equal(sha(bytes),sha256);parents.set(name,unzipSync(bytes));
}
for(const [name,hash]of Object.entries(manifest.hashes))assert.equal(sha(files[name]),hash);
for(const [name,{archive,sha256}]of Object.entries(manifest.references)){
  const bytes=parents.get(archive)[name];assert.equal(sha(bytes),sha256);files[name]=bytes;
}
const read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
test('actual GPU stagnation diagnostic completed without errors and retained source',()=>{
  assert.equal(manifest.mode,'stagnation');
  const owner=json('owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.deepEqual(json('probe/report.json').errors,[]);
  assert.match(read('probe/root-work.wgsl').toString(),/if \(tNext == t\) \{ qaRootWorkStalled=1u; \}/);
  for(const path of ['tools/helpers/seeded-root-work.mjs','tools/raster-seed-owner-gpu.mjs'])
    assert.equal(read(path).toString(),readFileSync(new URL('../'+path,import.meta.url),'utf8'));
});
test('same raw MRTs and sample counts disprove zero-advance hypothesis, not certify misses',()=>{
  const old=parents.get('seeded-root-work-20261115.zip');
  for(const name of ['covered.bin','covered-work.bin','fallback-work.bin'])
    assert.ok(read('probe/'+name).equals(Buffer.from(old['probe/'+name])));
  const work=read('probe/covered-work.bin');assert.equal(work.length,512*320*4);
  let stalled=0,exhausted=0,calls=0;
  for(let i=0;i<512*320;i++){
    const value=work.readUInt32LE(i*4);calls+=value&0x3fffffff;
    if(value&0x40000000)stalled++;
    if(value>>>31)exhausted++;
  }
  assert.deepEqual({stalled,exhausted,calls},{stalled:0,exhausted:1989,calls:12239052});
  assert.equal(json('probe/report.json').ordinaryAccepted,false);
});
