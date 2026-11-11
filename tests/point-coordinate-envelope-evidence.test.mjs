import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointCoordinateEnvelope} from '../tools/point-coordinate-envelope-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/point-coordinate-envelope-20261111/',import.meta.url),[]);
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>{assert.ok(e.archive.cases.point.files[n],n);return e.blob(e.archive.cases.point.files[n]);};
const parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const options={selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),canonicalSource:parent('atmosphere-query-counters.wgsl').toString()};
test('actual RTX point-coordinate samples stay within bounded segment arithmetic models',()=>{
  assert.equal(e.manifest.sha256,'a8c7760f60ec15a672e6c0545af0a3021025de7f7553a95c3736320b48ca4c41');
  assert.deepEqual(verifyPointCoordinateEnvelope(read,options),e.manifest.result);
  // Immutable historical source; default-model replay above remains exact.
  assert.equal(createHash('sha256').update(read('probe/point-ray-coordinate-envelope.mjs')).digest('hex'),
    'b46089a109e5e2b5061080942e7fa5a6b120d47b6614809750b94527bce3f273');
  for(const n of ['f32-coordinate-interval.mjs','height-envelope.mjs'])
    assert.ok(read('probe/'+n).equals(readFileSync(new URL('../engine/world/'+n,import.meta.url))));
});
test('all captured-ray contexts retain actual frame and ray bytes rather than guessed geography',()=>{
  const raw=parent('global-relief.bin'),field=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length)),records=parent('query-samples-sun-0-horizon.bin');
  assert.equal(createHash('sha256').update(raw).digest('hex'),JSON.parse(read('probe/report.json')).fieldSha256);
  const d=field[15],c=field[d+37],frames=[field.slice(d+4,d+36),field.slice(c+4,c+36)],contexts=JSON.parse(read('probe/contexts.json'));let next=0;
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259){
    for(let f=0;f<2;f++)for(const[t0,t1]of [[.01,100],[.01,1000],[1000,2000],[100000,101000]]){
      const v=contexts[next++];assert.equal(v.name,`ray${i/128}-frame${f}`);assert.deepEqual(v.frame,[...frames[f]]);
      assert.deepEqual(v.origin,[0,4,8].map(k=>records.readFloatLE(i+k)));assert.deepEqual(v.direction,[16,20,24].map(k=>records.readFloatLE(i+k)));assert.deepEqual([v.t0,v.t1],[t0,t1]);
    }
  }
  assert.equal(next,2184);assert.deepEqual(contexts.slice(next).map(v=>v.bound.status),['unknown','unknown']);
});
test('raw coordinate corruption and altered claimed interval bounds reject',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(1e15,0);
  assert.throws(()=>verifyPointCoordinateEnvelope(n=>n==='probe/actual.bin'?actual:read(n),options));
  const contexts=JSON.parse(read('probe/contexts.json'));contexts[0].bound.x.max=1e15;
  assert.throws(()=>verifyPointCoordinateEnvelope(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
});
