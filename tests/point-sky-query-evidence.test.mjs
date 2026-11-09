import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/point-sky-query-20261109/',import.meta.url);
const read=file=>readFile(new URL(file,root)),sha=b=>createHash('sha256').update(b).digest('hex');
const report=JSON.parse(await read('report.json'));

test('actual staged point sky retains exact inputs, source modules and successful process receipt',async()=>{
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.equal(report.fullSceneAccepted,false);
  const receipt=JSON.parse(await read('process-receipt.json'));assert.equal(receipt.exitCode,0);
  assert.equal(receipt.processAccepted,true);assert.equal(receipt.performanceAccepted,false);
  for(const [file,pin]of Object.entries(report.pins)){
    assert.match(file,/^[a-zA-Z0-9_.-]+$/);const bytes=await read(file);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
    if(file.startsWith('source-')){
      const path=file.slice(7).replaceAll('__','/'),current=await readFile(new URL('../'+path,import.meta.url));
      assert.equal(bytes.toString().replaceAll('\r\n','\n'),current.toString().replaceAll('\r\n','\n'),path);
    }
  }
  assert.deepEqual(await read('reference.bin'),await readFile(new URL('../docs/evidence/borrowed-sky-relief-20261109/exact.bin',import.meta.url)));
  assert.deepEqual(await read('firstRoot.wgsl'),await read('volumeRoot.wgsl'));
  assert.equal(report.compiles.find(s=>s.id==='volumeRoot').cacheHit,true);
});

test('all sixteen poisoned executions agree with the physical point-sky reference',async()=>{
  const output=await read('output.bin'),all=await read('all-outputs.bin'),reference=await read('reference.bin');
  assert.equal(output.length,2048*16);assert.equal(all.length,16*output.length);
  for(let i=0;i<16;i++)assert.deepEqual(all.subarray(i*output.length,(i+1)*output.length),output);
  let max=0,energy=0,difference=0;
  for(let i=0;i<output.length;i+=4){const a=output.readFloatLE(i),b=reference.readFloatLE(i);assert.ok(Number.isFinite(a)&&Number.isFinite(b));
    if(i%16===12){assert.equal(a,1);continue;}max=Math.max(max,Math.abs(a-b)/Math.max(Math.abs(b),1e-6));energy+=Math.abs(b);difference+=Math.abs(a-b);}
  assert.equal(max,report.maxRelative);assert.equal(difference/energy,report.relativeL1);assert.ok(max<.0001);
  const first=await read('first-query-state.bin');assert.equal(first.length,2048*8);let hits=0;
  for(let i=0;i<2048;i++){const value=first.readFloatLE(i*4);assert.ok(Number.isFinite(value));if(value>0)hits++;
    assert.equal(first.readUInt32LE(2048*4+i*4),17);}
  assert.equal(hits,report.firstRootHits);assert.equal(hits,0);
});

test('raw timestamps reproduce full graph plus resets and inspection without an FPS claim',async()=>{
  const raw=await read('timestamps.bin');assert.equal(report.cohorts,16);assert.equal(report.queriesPerCohort,14);
  assert.equal(raw.length,16*14*8);assert.equal(report.includesResets,true);
  const delta=(a,b)=>{const x=raw.readBigUInt64LE(a*8),y=raw.readBigUInt64LE(b*8);assert.ok(y>=x);return Number(y-x)/1e6;};
  for(const frame of report.frames){const base=frame.cohort*14;assert.equal(frame.totalMs,delta(base,base+13));
    assert.deepEqual(frame.stageMs,Array.from({length:6},(_,i)=>delta(base+2+i*2,base+3+i*2)));}
  const sorted=report.frames.slice(4).map(f=>f.totalMs).sort((a,b)=>a-b);
  assert.equal(report.warmedMedianMs,(sorted[5]+sorted[6])/2);
});

test('actual missing roots and mismatched generation cannot publish a sky table',async()=>{
  assert.deepEqual(report.controls.map(c=>c.name),['omit-first-root','omit-volume-root','mismatched-tag']);
  for(const control of report.controls){assert.equal(control.unwrittenNodes,2048);const bytes=await read(control.name+'.bin');
    assert.equal(bytes.length,2048*16);for(let i=0;i<bytes.length;i+=4)assert.ok(Number.isNaN(bytes.readFloatLE(i)),control.name);}
});
