import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reliefFieldGpuFixture} from './relief-field-gpu-probe.mjs';
import {reliefSplitSources} from './relief-split-source.mjs';
import {checkReliefSplit} from './relief-split-check.mjs';
import {decodeReliefSplitTimestamps,checkReliefMissingCamera} from './relief-split-profile.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyReliefSplit(read,{field,uniform,originalContexts,reference,canonicalSource,selectorSource,canonicalGraph=false,canonicalRayDiagnostic=false,portableAngles=false}){
  assert.equal(typeof canonicalGraph,'boolean');
  assert.equal(typeof canonicalRayDiagnostic,'boolean');assert.ok(!canonicalRayDiagnostic||canonicalGraph);
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(typeof portableAngles,'boolean');assert.ok(!portableAngles||canonicalGraph);assert.equal(r.portableAngles,portableAngles?true:undefined);
  assert.equal(r.canonicalRayDiagnostic!==undefined,canonicalRayDiagnostic,'Ray diagnostic needs explicit admission');
  assert.equal(r.canonicalGraph,canonicalGraph?true:undefined);
  if(canonicalGraph)assert.equal(r.referenceArchiveSha256,portableAngles?'3d15da03bb0e5ad85c6b9485cb7e2f27136e86f348ef550c40ba24f6119f6adf':'c991b1ac6caae06811c7c2cf2cad1a92e8735f067f78b5f0f8c975765a40c257');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.resourcesDestroyed,r.timestampSupported?11:8);
  const fixture=reliefFieldGpuFixture(field,JSON.parse(originalContexts));
  assert.deepEqual(r.inputs,{field:sha(field),uniform:sha(uniform),input:sha(fixture.input),hierarchy:sha(fixture.packet),reference:sha(reference)});
  assert.ok(read('probe/input.bin').equals(fixture.input));const sources=reliefSplitSources(canonicalSource,selectorSource,{canonicalGraph,portableAngles,envelopeCover:canonicalGraph});
  for(const[k,code]of Object.entries(sources)){
    assert.equal(read('probe/'+k+'.wgsl').toString(),code);assert.ok(!json('probe/'+k+'-diagnostics.json').some(m=>m.type==='error'));
    assert.equal(r.pipelines[k].sourceBytes,Buffer.byteLength(code));assert.ok(Number.isFinite(r.pipelines[k].prepareMs)&&r.pipelines[k].prepareMs>=r.pipelines[k].moduleMs&&r.pipelines[k].moduleMs>=0);
  }
  assert.equal(r.samples.length,5);let previous=0n;const totals=[];
  r.samples.forEach((s,i)=>{
    assert.equal(s.phase,i===0?'first':'steady');assert.ok(Number.isFinite(s.submitReadbackWallMs)&&s.submitReadbackWallMs>=0);
    assert.deepEqual(checkReliefSplit(read('probe/work-'+i+'.bin'),reference),s.checked);
    if(r.timestampSupported){const b=read('probe/timestamps-'+i+'.bin');assert.ok(b.readBigUInt64LE(0)>=previous,'Timestamp batches must be fresh/ordered');previous=b.readBigUInt64LE(72);assert.deepEqual(decodeReliefSplitTimestamps(b),s.gpuMs);totals.push(s.gpuMs.total);}
    else assert.equal(s.gpuMs,null);
  });
  const negative=checkReliefMissingCamera(read('probe/missing-camera.bin'),reference);assert.equal(r.missingCameraSuppressed,negative.suppressed);
  return{contexts:fixture.rows.length,pipelines:4,dispatches:5,checkedBatches:5,timestampProfile:r.timestampSupported===true,steadyGpuTotalsMs:totals.slice(1),missingCamera:negative,resourcesDestroyed:r.resourcesDestroyed};
}
