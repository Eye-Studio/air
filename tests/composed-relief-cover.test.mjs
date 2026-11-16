import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {composedReliefFixture} from '../tools/composed-relief-probe.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const raw=n=>e.blob(e.archive.cases.attribution.files['probe/'+n]);
const bytes=raw('global-relief.bin'),packet=new Float32Array(Uint8Array.from(bytes).buffer);
const fixture=composedReliefFixture(raw('query-uniforms-sun-0-horizon.bin'),raw('query-samples-sun-0-horizon.bin'),bytes);
test('cover is explicit and default exact result remains unchanged',()=>{
  const original=buildComposedReliefEnvelope(packet),exact=buildComposedReliefEnvelope(packet,{heightQuery:'exact'});
  const cover=buildComposedReliefEnvelope(packet,{heightQuery:'cover'});
  assert.equal(original.heightQueryPolicy,undefined);assert.equal(cover.heightQueryPolicy,'conservative-cover');
  assert.equal(cover.gpuCertified,false);
  const rows=[...fixture.contexts.filter(c=>c.bound.status==='bounded').slice(0,32),
    ...fixture.contexts.filter(c=>c.name.endsWith('-control'))];
  let bounded=0;
  for(const row of rows){
    const reference=exact.querySegment(row),candidate=cover.querySegment(row);
    assert.deepEqual(reference,original.querySegment(row));
    if(candidate.status==='bounded'){
      bounded++;assert.equal(reference.status,'bounded');
      assert.ok(candidate.field.min<=reference.field.min&&candidate.field.max>=reference.field.max);
      assert.equal(candidate.gpuCertified,false);
    }else{assert.equal(candidate.status,'unknown');assert.equal(candidate.field,undefined);}
  }
  assert.ok(bounded>0);
  for(const heightQuery of [null,false,1,'fast',''])assert.throws(()=>buildComposedReliefEnvelope(packet,{heightQuery}),/query policy/);
});
