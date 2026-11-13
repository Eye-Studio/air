import test from 'node:test';
import assert from 'node:assert/strict';
import {observeQueueHeartbeat as observe} from '../tools/helpers/queue-heartbeat.mjs';

function host(){let now=0,callback,cleared=false;return {
  clock:()=>now,schedule:fn=>(callback=fn,17),cancel:id=>{assert.equal(id,17);cleared=true;},
  advance:value=>{now+=value;},beat:()=>callback(),cleared:()=>cleared,
};}
test('responsive and starved hosts remain distinguishable at identical queue wait',async()=>{
  const a=host(),b=host();
  const responsive=await observe({...a,wait:async()=>{for(let i=0;i<100;i++){a.advance(1);a.beat();}}});
  const starved=await observe({...b,wait:async()=>{b.advance(100);}});
  assert.equal(responsive.waitMs,100);assert.equal(starved.waitMs,100);
  assert.equal(responsive.maximumGapMs,1);assert.equal(responsive.count,100);
  assert.equal(starved.maximumGapMs,100);assert.equal(starved.count,0);
  assert.ok(a.cleared()&&b.cleared());
});
test('failed waits and bad timer clocks clear the timer without a success record',async()=>{
  const a=host(),error=new Error('failed');
  await assert.rejects(observe({...a,wait:async()=>{throw error;}}),e=>e===error);assert.ok(a.cleared());
  const b=host();await assert.rejects(observe({...b,wait:async()=>{b.advance(-1);b.beat();}}),/Monotonic/);
  assert.ok(b.cleared());
});
