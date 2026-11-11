import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointGridValues} from '../tools/point-grid-value-evidence.mjs';
import {boundPointRayCoordinates} from '../engine/world/point-ray-coordinate-envelope.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/point-grid-values-20261111/',import.meta.url),[]);
const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>evidence.blob(evidence.archive.cases.values.files[n]);
const parent=n=>source.blob(source.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),records:parent('query-samples-sun-0-horizon.bin'),
  selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),
  canonicalSource:parent('atmosphere-query-counters.wgsl').toString()};

test('archived RTX point-grid samples enclose actual bilinear heights and smoothstep weights',()=>{
  assert.equal(evidence.manifest.sha256,'b3caaebc920f8c165d35c4914ba5ecc841f6f69ee99fcb70786ca3ae9af70347');
  assert.equal(source.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.deepEqual(verifyPointGridValues(read,options),evidence.manifest.result);
  // Original GPU capture predates the explicit support-crossing option.
  assert.equal(createHash('sha256').update(read('probe/point-grid-value-envelope.mjs')).digest('hex'),
    'b436a491f72e551a79b8a346deecb978b55ab1401c11ec7c0e170ef9887e18b3');
  assert.equal(createHash('sha256').update(read('probe/point-ray-coordinate-envelope.mjs')).digest('hex'),
    'b46089a109e5e2b5061080942e7fa5a6b120d47b6614809750b94527bce3f273');
  for(const name of ['f32-coordinate-interval.mjs','height-envelope.mjs','height-f32-envelope.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../engine/world/'+name,import.meta.url))));
});

test('self-consistent changed fixture frame and changed shader entrypoint reject',()=>{
  const contexts=JSON.parse(read('probe/contexts.json')),input=Buffer.from(read('probe/input.bin'));
  contexts[0].frame[24]+=1;
  contexts[0].bound=boundPointRayCoordinates({...contexts[0],frame:new Float32Array(contexts[0].frame)});
  for(let k=0;k<5;k++)input.writeFloatLE(contexts[0].frame[24],k*176+24*4);
  assert.throws(()=>verifyPointGridValues(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):n==='probe/input.bin'?input:read(n),options));
  const shader=read('probe/shader.wgsl').toString().replace('vec4f(coordinate,pointHeightSample','vec4f(coordinate*0.0,pointHeightSample');
  assert.throws(()=>verifyPointGridValues(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
});

test('all real value contexts retain captured ray/frame/height-offset bytes and six segment ranges',()=>{
  const raw=options.field,field=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
  const d=field[15],offsets=[d,field[d+37]],records=parent('query-samples-sun-0-horizon.bin');
  const contexts=JSON.parse(read('probe/contexts.json'));let next=0;
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259){
    for(let f=0;f<2;f++)for(const span of [[.01,100],[.01,1000],[1000,2000],[100000,101000],[5000,6000],[10000,11000]]){
      const v=contexts[next++],at=offsets[f];
      assert.equal(v.name,`ray${i/128}-frame${f}`);
      assert.deepEqual(v.frame,[...field.slice(at+4,at+36)]);assert.equal(v.dataOffset,field[at+2]);
      assert.deepEqual(v.origin,[0,4,8].map(k=>records.readFloatLE(i+k)));
      assert.deepEqual(v.direction,[16,20,24].map(k=>records.readFloatLE(i+k)));
      assert.deepEqual([v.t0,v.t1],span);
    }
  }
  assert.equal(next,3276);
  assert.deepEqual(contexts.slice(next).map(v=>v.valueBound.status),['unknown','unknown','bounded','unknown']);
});

test('height, weight, interval, input and field corruption reject independently',()=>{
  for(const offset of [8,12]){
    const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(1e15,offset);
    assert.throws(()=>verifyPointGridValues(n=>n==='probe/actual.bin'?actual:read(n),options));
  }
  const contexts=JSON.parse(read('probe/contexts.json'));
  const bounded=contexts.find(v=>v.valueBound.status==='bounded');bounded.valueBound.height.max=1e15;
  assert.throws(()=>verifyPointGridValues(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
  const input=Buffer.from(read('probe/input.bin'));input.writeFloatLE(0,164);
  assert.throws(()=>verifyPointGridValues(n=>n==='probe/input.bin'?input:read(n),options));
  const field=Buffer.from(options.field);field[100]^=1;
  assert.throws(()=>verifyPointGridValues(read,{...options,field}));
});
