import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyComposedRelief} from '../tools/composed-relief-evidence.mjs';
import {boundParentRayCoordinates} from '../engine/world/parent-ray-coordinate-envelope.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>evidence.blob(evidence.archive.cases.composed.files[n]);
const parent=n=>upstream.blob(upstream.archive.cases.attribution.files['probe/'+n]);
const options={uniforms:parent('query-uniforms-sun-0-horizon.bin'),records:parent('query-samples-sun-0-horizon.bin'),field:parent('global-relief.bin'),
  canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};

test('actual RTX full field and all sampled components satisfy the composed segment model',()=>{
  assert.equal(evidence.manifest.sha256,'cd6938b8269b5836c87440e9eab6de60abb1a75b3a14f5a3bac9e8b7a7152c19');
  assert.equal(upstream.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.deepEqual(verifyComposedRelief(read,options),evidence.manifest.result);
  // Historical source predates the OFF-by-default opaque actor branch. Keep
  // its immutable identity; verifyComposedRelief still replays the default model.
  assert.equal(createHash('sha256').update(read('probe/composed-relief-envelope.mjs')).digest('hex'),
    '7dada059d85e093aa2cfb674f317162da689f2bcfa2e960fa6a77d7f4bbbf253');
  assert.equal(createHash('sha256').update(read('probe/radial-altitude-envelope.mjs')).digest('hex'),
    'dd1ca24359e49486655c29dcf021ebb8f4e92649701b1ec9e347fe9d7415ad15');
  assert.equal(createHash('sha256').update(read('probe/point-grid-value-envelope.mjs')).digest('hex'),
    'b436a491f72e551a79b8a346deecb978b55ab1401c11ec7c0e170ef9887e18b3');
  assert.equal(createHash('sha256').update(read('probe/point-ray-coordinate-envelope.mjs')).digest('hex'),
    'b46089a109e5e2b5061080942e7fa5a6b120d47b6614809750b94527bce3f273');
  // Preserve the captured implementation, then independently compare the current
  // DEFAULT policy. Added diagnostics are not a claim the new source ran on GPU.
  const historicalParent=read('probe/parent-ray-coordinate-envelope.mjs');
  assert.equal(createHash('sha256').update(historicalParent).digest('hex'),
    '8a3371d3db63dbe4bf5f00fc2516347cf898aabf9a0c2b1b76bfa96d204ff2ea');
  for(const name of ['planet-height-envelope.mjs','parent-grid-height-envelope.mjs',
    'point-actor-mask-envelope.mjs','height-f32-envelope.mjs','height-envelope.mjs','f32-coordinate-interval.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../engine/world/'+name,import.meta.url))));
  for(const name of ['composed-relief-probe.mjs','composed-relief-gpu.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../tools/'+name,import.meta.url))));
});

test('default parent coordinate policy replays captured source without repinning historical GPU evidence',async()=>{
  const source=read('probe/parent-ray-coordinate-envelope.mjs').toString();
  const dependency=new URL('../engine/world/f32-coordinate-interval.mjs',import.meta.url).href;
  const historical=await import('data:text/javascript;base64,'+Buffer.from(source.replace('./f32-coordinate-interval.mjs',dependency)).toString('base64'));
  const field=options.field,width=field.readFloatLE(8),height=field.readFloatLE(12);
  for(const context of JSON.parse(read('probe/contexts.json'))){
    const args={...context,width,height},old=historical.boundParentRayCoordinates(args);
    const current={...boundParentRayCoordinates(args)};
    delete current.directionBounds;delete current.failedAxes;
    assert.deepEqual(current,old);
  }
});

test('each 32B component, source input, interval and complete field call path are authenticated',()=>{
  const contexts=JSON.parse(read('probe/contexts.json')),index=contexts.findIndex(c=>c.bound.status==='bounded')*5;
  for(let k=0;k<8;k++){
    const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(1e15,index*32+k*4);
    assert.throws(()=>verifyComposedRelief(n=>n==='probe/actual.bin'?actual:read(n),options));
  }
  for(const name of ['uniforms','records','field']){
    const changed=Buffer.from(options[name]);changed[0]^=1;
    assert.throws(()=>verifyComposedRelief(read,{...options,[name]:changed}));
  }
  contexts[index/5].bound.field.max=1e15;
  assert.throws(()=>verifyComposedRelief(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
  const shader=read('probe/shader.wgsl').toString().replace('globalReliefField(pos),globalReliefSampleHeight','0.0,globalReliefSampleHeight');
  assert.throws(()=>verifyComposedRelief(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
  assert.throws(()=>verifyComposedRelief(read,{...options,canonicalSource:parent('atmosphere-query-counters.wgsl').toString()}));
});

test('signed controls cannot be replaced by positive-only misses or allzero field outputs',()=>{
  const contexts=JSON.parse(read('probe/contexts.json')),raw=read('probe/actual.bin');
  for(const name of ['inside-control','outside-control']){
    const index=contexts.findIndex(c=>c.name===name);assert.equal(contexts[index].bound.status,'bounded');
    const changed=Buffer.from(raw);for(let k=0;k<5;k++)changed.writeFloatLE(0,(index*5+k)*32);
    assert.throws(()=>verifyComposedRelief(n=>n==='probe/actual.bin'?changed:read(n),options));
  }
  for(const name of ['actor-blend','camera-correction']){
    const index=contexts.findIndex(c=>c.name===name);assert.equal(contexts[index].bound.status,'bounded');
    const changed=Buffer.from(raw);
    // Muting either final blend must reject, even though captured rays alone
    // do not exercise the camera correction at all.
    for(let k=0;k<5;k++)changed.writeFloatLE(0,(index*5+k)*32+(name==='actor-blend'?20:28));
    assert.throws(()=>verifyComposedRelief(n=>n==='probe/actual.bin'?changed:read(n),options));
    const muted=Buffer.from(raw);
    for(let k=0;k<5;k++){
      const at=(index*5+k)*32,parent=raw.readFloatLE(at+4),altitude=raw.readFloatLE(at+8),actor=raw.readFloatLE(at+16),a=raw.readFloatLE(at+20);
      const h=name==='actor-blend'?parent:Math.fround(Math.fround(parent*Math.fround(1-a))+Math.fround(actor*a));
      muted.writeFloatLE(Math.fround(altitude-h),at);
    }
    assert.throws(()=>verifyComposedRelief(n=>n==='probe/actual.bin'?muted:read(n),options));
  }
});
