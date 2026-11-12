import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyActorDiagnostic} from '../tools/pack-relief-actor-diagnostic.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/relief-latitude-inputs-20261112/',import.meta.url),[]);
const read=name=>e.blob(e.archive.cases.actor.files[name]);
test('actual latitude operands isolate normal-Y domain failure in every root request',async()=>{
  const result=await verifyActorDiagnostic(read,{coordinateDiagnostic:true,latitudeInputs:true});
  assert.deepEqual(result,e.manifest.result);assert.equal(result.crossZero.latitudeNumerator,273);
  assert.equal(result.invalid.latitudeNumerator,0);assert.equal(result.invalid.latitudeDenominator,0);
  const b=read('probe/actual.bin');
  for(let at=0;at<b.length;at+=240){
    assert.ok(b.readFloatLE(at+32)<=0&&b.readFloatLE(at+36)>=0);
    assert.ok(b.readFloatLE(at+40)>=2**-126&&b.readFloatLE(at+44)<=2**126);
  }
});
test('operand mode cannot be omitted or substituted for the older coordinate layout',async()=>{
  await assert.rejects(()=>verifyActorDiagnostic(read,{coordinateDiagnostic:true}));
  const b=Buffer.from(read('probe/actual.bin'));b.writeFloatLE(1,32);b.writeFloatLE(2,36);
  await assert.rejects(()=>verifyActorDiagnostic(n=>n==='probe/actual.bin'?b:read(n),{coordinateDiagnostic:true,latitudeInputs:true}));
});
