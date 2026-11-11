import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyAtmosphereQueryAttribution} from '../tools/atmosphere-query-attribution-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-attribution-complete-20261111/',import.meta.url),[]);
const refs=e.archive.cases.attribution.files,read=n=>{assert.ok(refs[n],n);return e.blob(refs[n]);};
const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
test('actual delivered horizon makes174572 full1024-step relief visibility queries without HDR changes',()=>{
  assert.equal(e.manifest.sha256,'1365fe19b0beaa5dcae55d2417096da7517035fa017846158e312bcda7590e21');
  const r=verifyAtmosphereQueryAttribution(read,selector);assert.deepEqual(r,e.manifest.result);
  const sums=Object.fromEntries(r.values.map(v=>[v.label,v.sum]));
  assert.equal(sums.retainedVisibilityQueries,174572);assert.equal(sums.globalReliefDistanceCalls,174572);
  assert.equal(sums.reliefLoopIterations,174572*1024);
  assert.equal(sums.reliefTraceSampleCalls,sums.reliefLoopIterations+174572);
  assert.equal(sums.pointLocalTraceCalls,0);assert.equal(sums.supportClampedSteps,0);
  const packet=read('probe/global-relief.bin');assert.equal(packet.readFloatLE(0),4);
});
test('independent counter verifier rejects changed raw work, missing captured state and altered original HDR',()=>{
  for(const name of ['probe/query-counters-sun-0-horizon.bin','probe/hdr-sun-0-horizon-candidate.bin','probe/atmosphere-query-counters.wgsl']){
    const changed=Buffer.from(read(name));changed[0]^=1;
    assert.throws(()=>verifyAtmosphereQueryAttribution(n=>n===name?changed:read(n),selector));
  }
  const sweep=JSON.parse(read('probe/sun-sweep.json'));sweep.states=[];
  assert.throws(()=>verifyAtmosphereQueryAttribution(n=>n==='probe/sun-sweep.json'?Buffer.from(JSON.stringify(sweep)):read(n),selector));
});
