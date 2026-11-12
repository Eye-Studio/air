import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeFrameClockObservation as summarize} from '../tools/helpers/frame-clock-summary.mjs';
const row=(hostMs,line='2026/11/12 12:00:00, 0, RTX, P2, 1500 MHz, 7000 MHz, 90 %, 120 W')=>({hostMs,line});
const observation=rows=>({diagnosticOnly:true,frames:[{index:0,hostStartMs:0,hostEndMs:10},{index:1,hostStartMs:10,hostEndMs:20}],
  clockObservation:{status:'captured',rows,stdoutTruncated:false}});

test('quoted CSV and matching optional units parse; inclusive boundaries correlate without interpolation',()=>{
  const o=observation([row(0,'"2026/11/12 12:00:00",0,"RTX, ""example""",P0,1800,7000,95,130'),row(10),row(30)]);
  const r=summarize(o);assert.deepEqual(r.errors,[]);assert.equal(r.sampleCount,3);
  assert.equal(r.frames[0].sampleCount,2);assert.equal(r.frames[1].sampleCount,1);
  assert.equal(r.cohort.sampleCount,2);assert.deepEqual(r.cohort.graphicsMHz,{samples:2,min:1500,max:1800});
  assert.equal(r.diagnosticOnly,true);assert.ok(!Object.hasOwn(r,'passed'));
});

test('unknown metrics remain null, empty and partial coverage remain explicit',()=>{
  const r=summarize(observation([row(2,'now,0,RTX,N/A,N/A,null,[Not Supported],unsupported')]));
  assert.deepEqual(r.errors,[]);assert.deepEqual(r.frames[0].powerW,{samples:0,min:null,max:null});
  assert.equal(r.frames[1].status,'unknown');assert.equal(r.coverage.sampledFrames,1);
  const empty=summarize(observation([]));assert.equal(empty.coverage.unknownFrames,2);assert.equal(empty.cohort.graphicsMHz.min,null);
});

test('malformed columns, quotes, units and nonfinite metrics produce errors not success',()=>{
  for(const line of ['now,0,RTX,P0,1,2,3','now,0,"RTX,P0,1,2,3,4',
    'now,0,RTX,P0,1 W,2 MHz,3 %,4 W','now,0,RTX,P0,NaN,2,3,4',
    'now,0,RTX,P0,1,2,101,4','now,0,"RTX"oops,P0,1,2,3,4']){
    const r=summarize(observation([row(1,line)]));assert.ok(r.errors.length);assert.equal(r.sampleCount,0);assert.equal(r.frames.length,0);
  }
});

test('invalid orders and bounds fail closed',()=>{
  for(const rows of [[row(2),row(1)],[row(NaN)],Array.from({length:4097},()=>row(1)),[row(1,'x'.repeat(65537))]])
    assert.ok(summarize(observation(rows)).errors.length);
  const o=observation([]);o.frames[1].hostStartMs=9;assert.ok(summarize(o).errors.length);
});

test('raw input is unchanged; incomplete observer metadata survives detached',()=>{
  const o=observation([row(3)]);Object.assign(o.clockObservation,{status:'timeout',stdoutTruncated:true,incompleteStdoutBytes:7,errors:['timeout']});
  const before=structuredClone(o),r=summarize(o);assert.deepEqual(o,before);
  assert.equal(r.observer.status,'timeout');assert.equal(r.observer.incompleteStdoutBytes,7);
  r.observer.rows[0].line='changed';assert.deepEqual(o,before);
});

test('multiple GPU indices reject mixed-device correlation and retain raw observer',()=>{
  const o=observation([row(1),row(2,'2026/11/12 12:00:00, 1, Other GPU, P0, 1800 MHz, 8000 MHz, 50 %, 100 W')]);
  const before=structuredClone(o),r=summarize(o);
  assert.ok(r.errors.some(error=>error.includes('Multiple GPU indices')));
  assert.deepEqual(r.frames,[]);assert.equal(r.sampleCount,0);
  assert.deepEqual(r.observer,o.clockObservation);assert.deepEqual(o,before);
});
