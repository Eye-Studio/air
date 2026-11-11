import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyRadialAltitude} from '../tools/radial-altitude-evidence.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/radial-altitude-20261111/',import.meta.url),[]);
const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>evidence.blob(evidence.archive.cases.altitude.files[n]);
const parent=n=>upstream.blob(upstream.archive.cases.attribution.files['probe/'+n]);
const options={uniforms:parent('query-uniforms-sun-0-horizon.bin'),records:parent('query-samples-sun-0-horizon.bin'),
  canonicalSource:parent('atmosphere-query-counters.wgsl').toString(),
  selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};

test('actual RTX radial heights enclose with original uploaded UBO and whole canonical shader',()=>{
  assert.equal(evidence.manifest.sha256,'9bc4b206ca7d05e910ad937ce41664ed53f1d09659b48c10bce4751207bf93ea');
  assert.equal(upstream.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.deepEqual(verifyRadialAltitude(read,options),evidence.manifest.result);
  for(const name of ['radial-altitude-envelope.mjs','f32-coordinate-interval.mjs','height-envelope.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../engine/world/'+name,import.meta.url))));
  for(const name of ['radial-altitude-probe.mjs','radial-altitude-gpu.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../tools/'+name,import.meta.url))));
});

test('radial evidence rejects altered raw altitude, supplied uniforms, rays, bounds and entrypoint',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(-1e15,0);
  assert.throws(()=>verifyRadialAltitude(n=>n==='probe/actual.bin'?actual:read(n),options));
  for(const name of ['uniforms','records']){
    const changed=Buffer.from(options[name]);changed[0]^=1;
    assert.throws(()=>verifyRadialAltitude(read,{...options,[name]:changed}));
  }
  const contexts=JSON.parse(read('probe/contexts.json'));contexts[0].bound.altitude.max=1e15;
  assert.throws(()=>verifyRadialAltitude(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
  const shader=read('probe/shader.wgsl').toString().replace('globalReliefRadialAltitude(c.ro.xyz+c.rd.xyz*c.sampleTime.x)','0.0');
  assert.throws(()=>verifyRadialAltitude(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
});

test('controls distinguish negative, tangent and radial height rather than merely matching enclosure counts',()=>{
  const contexts=JSON.parse(read('probe/contexts.json')),actual=read('probe/actual.bin');
  assert.equal(contexts.length,2462);assert.equal(contexts.filter(c=>c.cohort==='real').length,2457);
  const index=name=>contexts.findIndex(c=>c.name===name)*5;
  assert.ok(actual.readFloatLE(index('below-datum')*16)<-99);
  assert.ok(actual.readFloatLE(index('tangent')*16)>70);
  assert.ok(actual.readFloatLE(index('far-radial')*16)>99999);
  const changed=Buffer.from(actual);
  for(let i=0;i<5;i++)changed.writeFloatLE(0,(index('tangent')+i)*16);
  assert.throws(()=>verifyRadialAltitude(n=>n==='probe/actual.bin'?changed:read(n),options));
  assert.equal(contexts.at(-1).bound.status,'unknown');
});
