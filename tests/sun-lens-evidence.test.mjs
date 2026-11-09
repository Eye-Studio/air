import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createFixture,validateCaptures} from '../tools/sun-lens-transmission-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
test('Sun lens actual GPU receipt authenticates and recomputes every captured channel',async()=>{
 const archive=readFileSync(new URL('../docs/evidence/sun-lens-transmission-20261109/gpu.zip',import.meta.url));
 assert.equal(sha(archive),'1b5b0e08a98bcefc78ef9341e742da1f7b0a965847758253b85610c9c62bad2b');
 const files=unzipSync(archive),read=name=>{const b=files['sun-lens-gpu-20261109/'+name];assert.ok(b,name);return Buffer.from(b);};
 const index=JSON.parse(read('index.json'));for(const [name,pin]of Object.entries(index.pins)){
  const b=read(name);assert.equal(b.length,pin.bytes,name);assert.equal(sha(b),pin.sha256,name);
 }
 const report=JSON.parse(read('report.json')),parent=JSON.parse(read('parent-report.json'));
 assert.equal(parent.passed,true);assert.equal(parent.timedOut,false);assert.equal(parent.code,0);
 assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.ok(report.scopes.every(x=>x===null));
 assert.ok(report.cleanup.every(x=>x.ok));
 for(const key of ['ordinaryAccepted','performanceAccepted','qualityAccepted'])assert.equal(report[key],false);
 const fixture=await createFixture();
 assert.equal(read('canonical.wgsl').toString(),fixture.canonical);assert.equal(read('modified.wgsl').toString(),fixture.modified);
 const captures=fixture.cases.map(c=>({canonical:read(c.name+'-canonical.bin'),modified:read(c.name+'-modified.bin')}));
 assert.deepEqual(validateCaptures(fixture.cases,captures),report.cases);
 assert.equal(report.compiles[0].label,'pro-output');assert.equal(report.compiles[0].entryPoint,'outputMain');
 assert.equal(report.compiles[0].dispatch,false);
});
