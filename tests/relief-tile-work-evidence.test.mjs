import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeReliefTileWork } from '../tools/relief-tile-work.mjs';
import { analyzeSolarReliefCounters, analyzeSolarScopeCounters } from '../tools/specular-solar-relief-counters.mjs';

const root=new URL('../docs/evidence/relief-tile-work-20261107/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
const sha=b=>createHash('sha256').update(b).digest('hex');
function get(name){
  const entry=manifest.files.find(x=>x.file===name+'.gz');assert.ok(entry);
  const b=gunzipSync(readFileSync(new URL(entry.file,root)),{maxOutputLength:4*1024*1024});
  assert.equal(b.length,entry.bytes);assert.equal(sha(b),entry.sha256);return b;
}

test('retained full-frame GPU counts partition exactly onto all twelve actual captured tiles',()=>{
  const raw=get('report.json');assert.equal(sha(raw),'adb12c16f89e2996a1c6f18a865b42aadaa6bc7edaad7c49e6e0b4a7625c1b6a');
  const report=JSON.parse(raw),expand=get('expand.rgba16float'),solar=get('solar.rgba16float'),scopes=get('scopes.rgba16float');
  const proof=JSON.parse(get('source-proof.json'));assert.deepEqual(proof,report.sourceProof);
  assert.equal(proof.originalCaptureSha256,'7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596');
  assert.equal(proof.profileCaptureSha256,'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d');
  assert.equal(proof.wrapCaptureByteExact,true);assert.equal(proof.payloadUnchanged,true);assert.equal(proof.scheduleEqual,true);
  assert.equal(proof.newGpuExecution,false);assert.equal(proof.notPostWrapGpuCounterCapture,true);
  proof.diagnostics.forEach(x=>{assert.equal(x.repeatsEqual,true);assert.equal(x.repeatSha256.length,2);assert.equal(x.repeatSha256[0],x.repeatSha256[1]);});
  const tiles=report.analysis.tiles.map(x=>x.tile);assert.equal(tiles.length,12);
  const actual=analyzeReliefTileWork({expand,solar,scopes,width:788,height:559,tiles});assert.deepEqual(actual,report.analysis);
  assert.equal(actual.full.expand.totalSteps,486813);assert.equal(actual.full.solar.totalSteps,509967);
  assert.deepEqual(actual.full.scopes.totals,[120021,278567,81978,29401]);
  assert.equal(actual.tiles[6].expand.totalSteps,126416);assert.equal(actual.tiles[6].expand.totals[6].pixels,0);
  assert.equal(actual.tiles[6].expand.totals[5].steps,114779);assert.equal(actual.tiles[4].solar.totalSteps,2797);
  assert.equal(actual.tiles[5].solar.totalSteps,189128);assert.equal(actual.tiles[4].solar.maxSteps,1024);
  assert.equal(actual.performanceAccepted,false);assert.equal(report.performanceAccepted,false);assert.equal(report.ordinaryAccepted,false);
});

test('only two pixel maxima reach1024 and both map to volume-Sun scope, not proven budget exhaustion',()=>{
  const solar=get('solar.rgba16float'),scopes=get('scopes.rgba16float'),found=[];
  // 0x6400 is the exact binary16 encoding of1024 in the validated maximum channel.
  for(let index=0;index<788*559;index++)if(solar.readUInt16LE(index*8+6)===0x6400)found.push(index);
  assert.deepEqual(found,[201964,357523]);
  for(const [i,index]of found.entries()){
    const x=index%788,y=Math.floor(index/788);assert.deepEqual([x,y],i===0?[236,256]:[559,453]);
    const ref=solar.subarray(index*8,index*8+8),scope=scopes.subarray(index*8,index*8+8);
    const a=analyzeSolarReliefCounters(ref,1,1),b=analyzeSolarScopeCounters(scope,1,1,ref);
    assert.equal(a.maxSteps,1024);assert.equal(a.rootCalls,14);assert.equal(a.totalSteps,i===0?1045:1042);
    assert.deepEqual(b.totals,i===0?[0,15,6,1024]:[0,12,6,1024]);assert.equal(b.perPixelReferenceMatched,true);
    assert.equal('budgetExhausted' in a,false);
  }
});
