import test from 'node:test';
import assert from 'node:assert/strict';
import {measureFrameCompletion as measure} from '../tools/helpers/frame-completion-phases.mjs';

test('completion phases preserve full legacy interval and separate event-loop delay',async()=>{
  let time=12;const order=[];
  const stage=(name,delay)=>async()=>{order.push(name);time+=delay;};
  const result=await measure({start:10,submitMs:2,clock:()=>time,
    waitMapped:stage('mapped',3),waitQueue:stage('queue',5),yieldTurn:stage('yield',100),afterSubmit:stage('diagnostic',7)});
  assert.deepEqual(order,['mapped','queue','yield','diagnostic']);
  assert.deepEqual(result,{submitMs:2,fencedMs:117,completionPhases:{mappedWaitMs:3,queueWaitMs:5,
    eventLoopYieldMs:100,diagnosticMs:7,queueObservedAtMs:10}});
});

test('failed queue stage propagates and cannot manufacture a timing record',async()=>{
  const error=new Error('queue failed');let yielded=false;
  await assert.rejects(measure({start:0,submitMs:0,clock:()=>1,waitMapped:async()=>{},
    waitQueue:async()=>{throw error;},yieldTurn:async()=>{yielded=true;},afterSubmit:async()=>{}}),e=>e===error);
  assert.equal(yielded,false);
});
