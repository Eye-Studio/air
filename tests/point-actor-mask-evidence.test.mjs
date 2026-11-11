import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointActorMask} from '../tools/point-actor-mask-evidence.mjs';

const archive=loadRocketEvidence(new URL('../docs/evidence/point-actor-mask-20261111/',import.meta.url),[]);
const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>archive.blob(archive.archive.cases.mask.files[n]);
const parent=n=>upstream.blob(upstream.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),records:parent('query-samples-sun-0-horizon.bin'),
  canonicalSource:parent('atmosphere-query-counters.wgsl').toString(),
  selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};

test('RTX actor-mask raw values and entire original frame-loading shader pass independent archive checks',()=>{
  assert.equal(archive.manifest.sha256,'aa65126aabc13836a61c9acc214c561453c29cd9598d5aac68caa1295582b7c7');
  assert.equal(upstream.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.deepEqual(verifyPointActorMask(read,options),archive.manifest.result);
  assert.equal(createHash('sha256').update(read('probe/point-ray-coordinate-envelope.mjs')).digest('hex'),
    'b46089a109e5e2b5061080942e7fa5a6b120d47b6614809750b94527bce3f273');
  for(const name of ['point-actor-mask-envelope.mjs','f32-coordinate-interval.mjs','height-envelope.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../engine/world/'+name,import.meta.url))));
  for(const name of ['point-actor-mask-probe.mjs','point-actor-mask-gpu.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../tools/'+name,import.meta.url))));
});

test('changed raw mask, field, records, bounds and complete shader call path reject',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(100,8);
  assert.throws(()=>verifyPointActorMask(n=>n==='probe/actual.bin'?actual:read(n),options));
  for(const name of ['field','records']){
    const changed=Buffer.from(options[name]);changed[0]^=1;
    assert.throws(()=>verifyPointActorMask(read,{...options,[name]:changed}));
  }
  const contexts=JSON.parse(read('probe/contexts.json'));contexts[0].maskBound.mask.max=100;
  assert.throws(()=>verifyPointActorMask(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
  const shader=read('probe/shader.wgsl').toString().replace('globalReliefPointActorMask(position),1.0','0.0,1.0');
  assert.throws(()=>verifyPointActorMask(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
});

test('retained controls discriminate inside, edge, corner and far masks, not merely sample totals',()=>{
  const contexts=JSON.parse(read('probe/contexts.json')),actual=read('probe/actual.bin');
  const value=name=>actual.readFloatLE(contexts.findIndex(v=>v.name===name)*5*16+8);
  assert.equal(value('inside'),0);assert.equal(value('far'),1);
  assert.ok(value('edge-transition')>.45&&value('edge-transition')<.55);
  assert.ok(value('corner-transition')>.7&&value('corner-transition')<.9);
  const crossing=contexts.find(v=>v.name==='crossing').maskBound;
  assert.equal(crossing.status,'bounded');assert.equal(crossing.compositionAdmissible,false);
  assert.equal(contexts.at(-1).maskBound.status,'unknown');
  const changed=Buffer.from(actual),index=contexts.findIndex(c=>c.name==='crossing');
  for(let i=0;i<5;i++)changed.writeFloatLE(0,(index*5+i)*16+8);
  assert.throws(()=>verifyPointActorMask(n=>n==='probe/actual.bin'?changed:read(n),options));
});
