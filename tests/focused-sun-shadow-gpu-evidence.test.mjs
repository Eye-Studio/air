import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createFixture,createOracles,validateSamples,aggregateTimestamps} from '../tools/focused-sun-shadow-gpu.mjs';

test('actual focused-shadow captures retain every receiver control and aggregate timestamp',()=>{
 const archive=readFileSync(new URL('../docs/evidence/focused-sun-shadow-20261109/gpu.zip',import.meta.url));
 const sha=b=>createHash('sha256').update(b).digest('hex');
 assert.equal(sha(archive),'0ca0685d718616e802f9d7529eb6ee4903ca8c771dd37ef1f3e1beb121a7d7ac');
 const files=unzipSync(archive),prefix='focused-sun-shadow-aggregate64-20261109/';
 const read=name=>{const b=files[prefix+name];assert.ok(b,name);return Buffer.from(b);};
 const index=JSON.parse(read('index.json'));
 for(const[name,pin]of Object.entries(index.pins)){
  const bytes=read(name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 const f32=b=>new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
 const fixture=createFixture(),oracles=createOracles(fixture),report=JSON.parse(read('report.json'));
 assert.deepEqual(f32(read('positions.bin')),fixture.positions);
 assert.deepEqual(f32(read('oracle-f32x8.bin')),oracles);
 const captures=Object.fromEntries(report.cases.map(name=>[name,f32(read(name+'-receivers.bin'))]));
 assert.equal(report.cases.length,12);assert.equal(report.samplesPerCase,16727);
 assert.deepEqual(validateSamples(fixture,oracles,captures),report.stats);
 for(const timing of report.timings){
  assert.deepEqual(aggregateTimestamps(read(timing.name+'-timestamps.bin'),report.measurementRepetitions),timing.gpuMs);
 }
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanup,[]);
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);assert.equal(report.nativeAccepted,false);
 assert.match(new TextDecoder().decode(files['focused-sun-shadow-draw-20261109.log']),/producerInclusive>0/);
});
