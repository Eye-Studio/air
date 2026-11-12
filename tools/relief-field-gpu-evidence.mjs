import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reliefFieldGpuFixture,reliefFieldGpuShader,checkReliefFieldGpu} from './relief-field-gpu-probe.mjs';
import {canonicalReliefFieldShader,checkCanonicalReliefField} from './canonical-relief-field-source.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyReliefFieldGpu(read,{field,uniform,originalContexts,canonicalSource,selectorSource,historicalActual,
  envelopeCover=false,canonicalGraph=false,portableAngles=false,referenceBounds,referenceArchiveSha256}={}){
  assert.equal(typeof envelopeCover,'boolean','Explicit boolean cover verification required');
  assert.equal(typeof canonicalGraph,'boolean','Explicit canonical graph verification required');
  assert.equal(typeof portableAngles,'boolean');assert.ok(!portableAngles||canonicalGraph);
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(r.actorDiagnostic,undefined,'Intermediate diagnostic is not field evidence');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.resourcesDestroyed,envelopeCover?9:6);
  assert.equal(r.envelopeCover,envelopeCover?true:undefined);
  assert.equal(r.canonicalGraph,canonicalGraph?true:undefined);
  assert.equal(r.portableAngles,portableAngles?true:undefined);
  assert.equal(r.fieldSha256,sha(field));assert.equal(r.uniformSha256,sha(uniform));assert.ok(read('probe/uniform.bin').equals(uniform));
  assert.equal(r.originalContextsSha256,sha(originalContexts));assert.equal(r.canonicalSha256,sha(canonicalSource));
  const fixture=reliefFieldGpuFixture(field,JSON.parse(originalContexts));assert.equal(r.packetSha256,sha(fixture.packet));
  assert.deepEqual(json('probe/contexts.json'),fixture.rows);assert.deepEqual(json('probe/bases.json'),fixture.bases);assert.ok(read('probe/input.bin').equals(fixture.input));
  assert.equal(read('probe/shader.wgsl').toString(),(canonicalGraph?canonicalReliefFieldShader:reliefFieldGpuShader)(canonicalSource,selectorSource,{envelopeCover,portableAngles}));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(r.prepareMs)&&r.prepareMs>=0);
  const actual=read('probe/actual.bin'),result=canonicalGraph?checkCanonicalReliefField(actual,historicalActual):checkReliefFieldGpu(fixture,actual,historicalActual);assert.deepEqual(r.result,result);
  if(!envelopeCover)return result;
  if(!canonicalGraph)assert.equal(result.changedScalarRecords,0,'Cover must preserve every historical scalar record');
  assert.equal(referenceArchiveSha256,'46b87268a9051763849a673dd09b4d52bfcd753d23ceaf5589d0618b33d3e53b');
  const classify=bytes=>{
    assert.ok(Buffer.isBuffer(bytes));assert.equal(bytes.length,fixture.rows.length*240);
    const counts={positive:0,negative:0,straddling:0,unknown:0};
    for(let i=0;i<fixture.rows.length;i++){
      const at=i*240,policy=bytes.readUInt32LE(at+64),lo=bytes.readFloatLE(at),hi=bytes.readFloatLE(at+4);
      assert.ok([0,1,2].includes(policy));assert.ok(Number.isFinite(lo)&&Number.isFinite(hi));
      if(policy===0){assert.deepEqual([lo,hi],[1,-1]);counts.unknown++;}
      else{assert.ok(lo<=hi);if(lo>0)counts.positive++;else if(hi<0)counts.negative++;else counts.straddling++;}
    }
    return counts;
  };
  const coverage={candidate:classify(actual),reference:classify(referenceBounds),referenceArchiveSha256};
  assert.deepEqual(r.coverage,coverage);
  const raw=read('probe/timestamps.bin');assert.equal(raw.length,16);
  const start=raw.readBigUInt64LE(0),end=raw.readBigUInt64LE(8);
  assert.ok(start>0n&&end>=start&&end!==0xffffffffffffffffn&&end-start<=BigInt(Number.MAX_SAFE_INTEGER));
  const timing={timestampsNs:[String(start),String(end)],ms:Number(end-start)/1e6,
    scope:'Single field+five-scalar-samples dispatch; not bounds-only, FPS, P95 or paired speed acceptance',zeroDurationIsUnresolved:true};
  assert.deepEqual(r.gpuTiming,timing);
  return {result,coverage,timing};
}
