import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const name of ['relief','control'])test('borrowed-frame '+name+' evidence preserves numerical and process acceptance separately',async()=>{
  const root=new URL('../docs/evidence/borrowed-sky-'+name+'-20261109/',import.meta.url),read=file=>readFile(new URL(file,root));
  const report=JSON.parse(await read('report.json')),processReceipt=JSON.parse(await read('process-receipt.json'));
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  assert.equal(processReceipt.processAccepted,name==='control');assert.equal(processReceipt.performanceAccepted,false);
  assert.equal(processReceipt.spatialQualificationAccepted,false);
  for(const [file,pin]of Object.entries(report.pins)){
    assert.match(file,/^[a-zA-Z0-9_.-]+$/);const bytes=await read(file);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const refs=JSON.parse(await read('source-reference.json'));
  for(const ref of Object.values(refs).filter(v=>typeof v==='object')){
    assert.match(ref.path,/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/);
    const raw=gunzipSync(await readFile(new URL('../docs/evidence/'+ref.path,import.meta.url)),{maxOutputLength:21*1024*1024});
    assert.equal(sha(raw),ref.sha256);if(ref.bytes)assert.equal(raw.length,ref.bytes);
  }
  const a=await read('exact.bin'),b=await read('lookup.bin');assert.equal(a.length,2048*16);assert.equal(b.length,a.length);
  let maxRelative=0,energy=0,difference=0,nonzero=0;
  for(let i=0;i<a.length;i+=4){const x=a.readFloatLE(i),y=b.readFloatLE(i);assert.ok(Number.isFinite(x)&&Number.isFinite(y));
    if(i%16===12){assert.equal(x,1);assert.equal(y,1);continue;}if(x!==0)nonzero++;
    maxRelative=Math.max(maxRelative,Math.abs(x-y)/Math.max(Math.abs(x),1e-6));energy+=Math.abs(x);difference+=Math.abs(x-y);
  }
  assert.equal(nonzero,report.nonzero);assert.equal(maxRelative,report.maxRelative);assert.equal(difference/energy,report.relativeL1);
  assert.ok(maxRelative<.00002);assert.equal(report.retired.resources,0);assert.equal(report.retired.liveTickets,0);
  assert.equal(report.retired.allocations,1);assert.equal(report.retired.retirements,1);assert.deepEqual(report.retired.errors,[]);
  const source=await read('bake.wgsl');assert.equal(source.includes('fn intersectGlobalReliefDistance('),name==='relief');
});
