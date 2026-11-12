import assert from 'node:assert/strict';

const sequence=['canonical','candidate','candidate','canonical','canonical','candidate'];

/** Fixed QA schedule only; callers own rendering, observation and cost gates. */
export async function runAerialRgbCostCohorts({states,setEnabled,setState,draw,observe,checkpoint}={}){
  assert.ok(Array.isArray(states)&&states.length===12,'Twelve states required');
  assert.ok(states.every(s=>s&&typeof s==='object'&&typeof s.name==='string'&&s.name.length>0),'Named states required');
  assert.equal(new Set(states.map(s=>s.name)).size,12,'Unique state names required');
  for(const callback of [setEnabled,setState,draw,observe])assert.equal(typeof callback,'function','Required callback');
  assert.ok(checkpoint===undefined||typeof checkpoint==='function','Optional checkpoint callback');
  const ownedStates=structuredClone(states),cohorts=[];
  let failure;
  try{
    for(const [index,role]of sequence.entries()){
      const enabled=role==='candidate',cohort={index,enabled,states:[]};
      await setEnabled(enabled);
      for(const state of ownedStates){
        await setState(structuredClone(state));
        const row={name:state.name,frames:[]};
        for(let frame=0;frame<40;frame++){
          await draw();
          const sample=await observe();
          assert.ok(sample&&typeof sample==='object'&&!Array.isArray(sample),'Frame sample object required');
          row.frames.push(structuredClone(sample));
        }
        cohort.states.push(row);
        if(checkpoint)await checkpoint(structuredClone({index,enabled,state:row}));
      }
      cohorts.push(cohort);
    }
  }catch(error){failure={error};}
  try{await setEnabled(false);}catch(cleanup){
    if(failure)throw new AggregateError([failure.error,cleanup],'Cohort execution and cleanup failed',{cause:failure.error});
    throw cleanup;
  }
  if(failure)throw failure.error;
  return {schema:1,sequence:[...sequence],warmFrames:8,measuredFrames:32,cohorts};
}
