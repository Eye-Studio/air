import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {checkReliefExplicit} from '../tools/check-relief-explicit.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {reliefSplitSources} from '../tools/relief-split-source.mjs';
const capture=readFileSync(new URL('../docs/evidence/relief-explicit-latitude-20261112.json.gz',import.meta.url));
const archive=JSON.parse(gunzipSync(capture)),read=n=>Buffer.from(archive.files[n],'base64');
test('actual explicit graph replay covers all clipped rays with NEW scalar samples enclosed',()=>{
  assert.equal(createHash('sha256').update(capture).digest('hex'),'62a9f1e201b97827cf013ce989f0525c13a675ea99094b7c82c91b173a0b19e1');
  assert.deepEqual(checkReliefExplicit(read),{rays:273,queries:12077,enclosed:9575,clear:273});
});
test('stale tickets, changed rays and fabricated positive coverage reject',()=>{
  for(const name of ['adaptive-ticket-1.json','adaptive-rays.json','adaptive-work-13.bin']){
    const changed=read(name);
    if(name.includes('ticket')){const j=JSON.parse(changed);j[0].epoch++;assert.throws(()=>checkReliefExplicit(n=>n===name?Buffer.from(JSON.stringify(j)):read(n)));}
    else if(name.includes('rays')){const j=JSON.parse(changed);j[0].origin[0]++;assert.throws(()=>checkReliefExplicit(n=>n===name?Buffer.from(JSON.stringify(j)):read(n)));}
    else {changed.writeFloatLE(-1,0);assert.throws(()=>checkReliefExplicit(n=>n===name?changed:read(n)));}
  }
});
test('every fixed batch and non-field channel retains complete structural admission',()=>{
  for(const [name,offset] of [['work-4.bin',80],['work-3.bin',68],['adaptive-work-0.bin',8]]){
    const changed=read(name);changed.writeUInt32LE(0x7fc00000,offset);
    assert.throws(()=>checkReliefExplicit(n=>n===name?changed:read(n)));
  }
});
test('scoped transforms preserve every actually compiled shader byte',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const canonical=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
  const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const sources=reliefSplitSources(canonical,selector,{explicitLatitude:true,atanReserve:true,diagnostics:true});
  for(const [key,source] of Object.entries(sources))assert.equal(source,read(key+'.wgsl').toString());
});
