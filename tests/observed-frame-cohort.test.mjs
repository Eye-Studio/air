import test from 'node:test';
import assert from 'node:assert/strict';
import {captureObservedFrames as capture} from '../tools/helpers/observed-frame-cohort.mjs';

test('disabled awaits exactly count draws without clock/observer effects',async()=>{
  const log=[];let active=false;
  assert.equal(await capture({count:3,draw:async()=>{assert.equal(active,false);active=true;await Promise.resolve();log.push('draw');active=false;},
    startObserver:()=>{throw Error('observer called');},now:()=>{throw Error('clock called');}}),null);
  assert.equal(log.length,3);
});

test('enabled starts once, brackets awaited draws, and awaits stop',async()=>{
  const log=[],times=[0,1,1,3];let starts=0,stops=0;
  const report={available:true,rows:[]};
  const result=await capture({count:2,observe:true,now:()=>{log.push('clock');return times.shift();},
    startObserver:()=>{starts++;log.push('start');return {stop:async()=>{stops++;await Promise.resolve();log.push('stop');return report;}};},
    draw:async()=>{log.push('draw-start');await Promise.resolve();log.push('draw-end');}});
  assert.equal(starts,1);assert.equal(stops,1);assert.strictEqual(result.clockObservation,report);
  assert.deepEqual(result.frames,[{index:0,hostStartMs:0,hostEndMs:1},{index:1,hostStartMs:1,hostEndMs:3}]);
  assert.deepEqual(log,['start','clock','draw-start','draw-end','clock','clock','draw-start','draw-end','clock','stop']);
  assert.equal(result.diagnosticOnly,true);
});

test('draw failure preserves original error and records no false completed frame',async()=>{
  const original=Error('draw failed'),report={status:'captured'};let draws=0,stops=0,time=0;
  await assert.rejects(capture({count:3,observe:true,now:()=>time++,
    startObserver:()=>({stop:async()=>{stops++;return report;}}),draw:async()=>{if(++draws===2)throw original;}}),error=>{
      assert.strictEqual(error,original);assert.equal(error.cohortObservation.frames.length,1);
      assert.equal(error.cohortObservation.failedFrame.index,1);assert.strictEqual(error.cohortObservation.clockObservation,report);return true;
    });
  assert.equal(stops,1);assert.equal(draws,2);
});

test('start and stop failures never retry; cleanup error does not replace draw error',async()=>{
  const spawn=Error('start failed');let starts=0;
  await assert.rejects(capture({count:1,observe:true,draw:()=>assert.fail(),startObserver:()=>{starts++;throw spawn;}}),e=>e===spawn&&e.cohortObservation.clockObservation===null);
  assert.equal(starts,1);
  const stop=Error('stop failed');
  await assert.rejects(capture({count:1,observe:true,draw:()=>{},now:()=>0,startObserver:()=>({stop:()=>{throw stop;}})}),e=>e===stop&&e.cohortObservation.frames.length===1);
  const draw=Error('primary');
  await assert.rejects(capture({count:1,observe:true,draw:()=>{throw draw;},now:()=>0,startObserver:()=>({stop:()=>{throw stop;}})}),e=>
    e===draw&&e.cohortObservation.cleanupErrors[0].includes('stop failed'));
});

test('invalid clocks fail closed and still stop; finite equal and zero clocks are allowed',async()=>{
  for(const times of [[NaN],[0,Infinity],[2,1],[0,1,0]]){
    let stops=0;await assert.rejects(capture({count:2,observe:true,draw:()=>{},now:()=>times.shift(),
      startObserver:()=>({stop:()=>{stops++;return {};}})}),/monotonic/);assert.equal(stops,1);
  }
});

test('invalid admission has no observer effects',async()=>{
  for(const options of [{count:0},{count:1025},{count:1.5},{count:1,draw:null},{count:1,observe:1}])
    await assert.rejects(capture({draw:()=>{},startObserver:()=>assert.fail(),...options}));
});

test('primitive and frozen errors retain their cause with partial evidence',async()=>{
  for(const original of [undefined,Object.freeze(Error('frozen'))]){
    await assert.rejects(capture({count:1,observe:true,now:()=>0,draw:()=>{throw original;},
      startObserver:()=>({stop:()=>({status:'stopped'})})}),error=>{
        assert.strictEqual(error.cause,original);assert.equal(error.cohortObservation.frames.length,0);return true;
      });
  }
});
