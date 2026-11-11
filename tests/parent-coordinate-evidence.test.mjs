import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyParentCoordinate} from '../tools/parent-coordinate-evidence.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/parent-coordinate-20261111/',import.meta.url),[]);
const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>evidence.blob(evidence.archive.cases.parent.files[n]);
const parent=n=>upstream.blob(upstream.archive.cases.attribution.files['probe/'+n]);
const options={uniforms:parent('query-uniforms-sun-0-horizon.bin'),records:parent('query-samples-sun-0-horizon.bin'),field:parent('global-relief.bin'),
  canonicalSource:parent('atmosphere-query-counters.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};

test('RTX parent geographic/ERP coordinates retain original field header, UBO, rays and whole probe source',()=>{
  assert.equal(evidence.manifest.sha256,'e6b7ce81c1f892f68cb3b861f94d372f732fad872f3e059a33dc1c4a2aa2826e');
  assert.equal(upstream.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.deepEqual(verifyParentCoordinate(read,options),evidence.manifest.result);
  for(const name of ['parent-ray-coordinate-envelope.mjs','f32-coordinate-interval.mjs','height-envelope.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../engine/world/'+name,import.meta.url))));
  for(const name of ['parent-coordinate-probe.mjs','parent-coordinate-gpu.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../tools/'+name,import.meta.url))));
});

test('parent evidence rejects raw coordinates, header, source inputs, intervals and call-path corruption',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(-1e15,0);
  assert.throws(()=>verifyParentCoordinate(n=>n==='probe/actual.bin'?actual:read(n),options));
  for(const name of ['uniforms','records','field']){
    const changed=Buffer.from(options[name]);changed[0]^=1;
    assert.throws(()=>verifyParentCoordinate(read,{...options,[name]:changed}));
  }
  const header=Buffer.from(read('probe/header.bin'));header.writeFloatLE(4320,8);
  assert.throws(()=>verifyParentCoordinate(n=>n==='probe/header.bin'?header:read(n),options));
  const contexts=JSON.parse(read('probe/contexts.json')),bounded=contexts.find(v=>v.bound.status==='bounded');bounded.bound.texels.x0--;
  assert.throws(()=>verifyParentCoordinate(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
  const shader=read('probe/shader.wgsl').toString().replace('vec4f(ll,qaParentCoordinate(ll.x,ll.y))','vec4f(0.0)');
  assert.throws(()=>verifyParentCoordinate(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
});

test('supported hemisphere controls and unsupported domains are distinct from passed samples',()=>{
  const contexts=JSON.parse(read('probe/contexts.json')),actual=read('probe/actual.bin');
  const at=name=>contexts.findIndex(c=>c.name===name)*5;
  assert.equal(contexts.length,2462);assert.equal(contexts.filter(c=>c.cohort==='real').length,2457);
  assert.ok(actual.readFloatLE(at('northwest')*16)>0&&actual.readFloatLE(at('northwest')*16+4)<0);
  assert.ok(actual.readFloatLE(at('southeast')*16)<0&&actual.readFloatLE(at('southeast')*16+4)>0);
  for(const name of ['northeast','northwest','southeast'])assert.equal(contexts.find(c=>c.name===name).bound.status,'bounded');
  assert.equal(contexts.find(c=>c.name==='near-pole').bound.status,'unknown');
  assert.equal(contexts.find(c=>c.name==='negative-z').bound.status,'unknown');
  const changed=Buffer.from(actual);changed.fill(0,at('northeast')*16,(at('northeast')+5)*16);
  assert.throws(()=>verifyParentCoordinate(n=>n==='probe/actual.bin'?changed:read(n),options));
});
