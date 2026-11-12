import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyCanonicalRayDiagnostic} from '../tools/relief-canonical-rays-evidence.mjs';
const load=name=>loadRocketEvidence(new URL('../docs/evidence/'+name+'/',import.meta.url),[]);
const capture=load('relief-canonical-rays-20261112'),parent=load('atmosphere-query-samples-complete-20261111'),field=load('relief-canonical-field-20261112');
const read=name=>capture.blob(capture.archive.cases.split.files[name]);
const options={rawRays:parent.blob(parent.archive.cases.attribution.files['probe/query-samples-sun-0-horizon.bin']),bases:JSON.parse(field.blob(field.archive.cases.field.files['probe/bases.json']))};
test('actual canonical bounded-ray replay retains zero clear and complete UNKNOWN coverage',()=>{
  assert.deepEqual(verifyCanonicalRayDiagnostic(read,options),{rays:273,batches:4,queries:2184,clear:0,unknown:273,gpuMs:1.0485760000000002});
});
test('altered ray packing, opaque graph, ticket and final clearance reject',()=>{
  for(const name of ['probe/adaptive-input-0.bin','probe/adaptive-work-0.bin','probe/adaptive-ticket-0.json','probe/adaptive-final.json']){
    let bytes=Buffer.from(read(name));
    if(name.includes('work'))bytes.writeUInt32LE(1,64);
    else if(name.includes('ticket')){const value=JSON.parse(bytes);value[0].id++;bytes=Buffer.from(JSON.stringify(value));}
    else if(name.includes('final')){const value=JSON.parse(bytes);value[0].status='clear';bytes=Buffer.from(JSON.stringify(value));}
    else bytes[0]^=1;
    assert.throws(()=>verifyCanonicalRayDiagnostic(n=>n===name?bytes:read(n),options));
  }
});
