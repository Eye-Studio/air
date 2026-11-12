import test from 'node:test';
import assert from 'node:assert/strict';
import {runAerialRgbCostCohorts as run} from '../tools/helpers/aerial-rgb-cost-cohort.mjs';
const states=()=>Array.from({length:12},(_,i)=>({name:'state-'+i,view:{i}}));
const callbacks=()=>({states:states(),setEnabled:async()=>{},setState:async()=>{},draw:async()=>{},observe:()=>({})});

test('fixed ABBAAB visits all states with forty awaited draws and detached samples/checkpoints',async()=>{
  const input=states(),events=[],modes=[],checkpoints=[],sample={nested:{n:0}};
  let current,draws=0,pending=false;
  const result=await run({states:input,
    async setEnabled(enabled){modes.push(enabled);events.push('mode');},
    async setState(state){current=state.name;state.view.i=-1;events.push(current);},
    async draw(){assert.equal(pending,false);pending=true;await Promise.resolve();draws++;pending=false;},
    observe(){assert.equal(pending,false);sample.nested.n=draws;return sample;},
    async checkpoint(value){checkpoints.push(structuredClone(value));value.state.frames[0].nested.n=-1;},
  });
  assert.deepEqual(modes,[false,true,true,false,false,true,false]);assert.equal(draws,2880);
  assert.equal(checkpoints.length,72);assert.equal(events.length,79);
  assert.deepEqual(result.sequence,['canonical','candidate','candidate','canonical','canonical','candidate']);
  assert.equal(result.schema,1);assert.equal(result.warmFrames,8);assert.equal(result.measuredFrames,32);
  result.cohorts.forEach((c,i)=>{
    assert.equal(c.index,i);assert.equal(c.enabled,modes[i]);assert.equal(c.states.length,12);
    c.states.forEach((s,j)=>{assert.equal(s.name,'state-'+j);assert.equal(s.frames.length,40);
      assert.equal(s.frames[0].nested.n,i*480+j*40+1);});
  });
  assert.deepEqual(input,states());assert.equal(current,'state-11');
});

test('each failure stops without retries and always disables',async()=>{
  for(const stage of ['setState','draw','observe','checkpoint']){
    const error=Error(stage),modes=[],options=callbacks();let calls=0;
    options.setEnabled=async x=>{modes.push(x);};
    options[stage]=async()=>{calls++;throw error;};
    await assert.rejects(run(options),e=>e===error);
    assert.equal(calls,1);assert.deepEqual(modes,[false,false]);
  }
});

test('initial enable failure still disables; cleanup preserves both errors',async()=>{
  const original=Error('draw'),cleanup=Error('cleanup');let calls=0;
  await assert.rejects(run({...callbacks(),draw:()=>{throw original;},setEnabled:()=>{if(++calls===2)throw cleanup;}}),e=>{
    assert.ok(e instanceof AggregateError);assert.deepEqual(e.errors,[original,cleanup]);assert.equal(e.cause,original);return true;
  });
  calls=0;await assert.rejects(run({...callbacks(),setEnabled:()=>{if(++calls===1)throw original;}}),e=>e===original);
  assert.equal(calls,2);
});

test('malformed schedules and dependencies reject before callbacks',async()=>{
  let calls=0;
  for(const change of [{states:states().slice(1)},{states:states().fill({name:'same'})},
    {states:states().map(s=>({...s,name:''}))},{draw:null},{observe:false},{checkpoint:1}]){
    await assert.rejects(run({...callbacks(),setEnabled:()=>{calls++;},...change}));
  }
  assert.equal(calls,0);
});
