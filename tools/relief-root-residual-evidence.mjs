import assert from 'node:assert/strict';

export function evaluateReliefResiduals(states, values, count) {
  assert.ok(Number.isSafeInteger(count) && count > 0);
  assert.equal(states.length, count * 96);
  assert.equal(values.length, count * 16);
  let hits=0,fullFieldFailures=0,traceFieldFailures=0,maxFullField=0,maxTraceField=0;
  for(let i=0;i<count;i++){
    const status=states.readUInt32LE(i*96+80);
    assert.ok(status===1||status===2,'Only completed states may be evaluated');
    const v=Array.from({length:4},(_,c)=>values.readFloatLE(i*16+c*4));
    assert.ok(v.every(Number.isFinite),'Residual output was not fully written');
    if(status===2){assert.equal(v[0],-1);continue;}
    // Status, not positive distance, admits a hit: t == 0 is valid.
    hits++;assert.equal(v[0],states.readFloatLE(i*96+72));
    assert.ok(v[0]>=0);assert.equal(v[3],Math.fround(Math.max(.05,Math.abs(v[0])*Math.fround(1e-6))));
    fullFieldFailures+=Math.abs(v[1])>v[3];traceFieldFailures+=Math.abs(v[2])>v[3];
    maxFullField=Math.max(maxFullField,Math.abs(v[1]));maxTraceField=Math.max(maxTraceField,Math.abs(v[2]));
  }
  assert.ok(hits>0,'An empty-hit fixture does not qualify residual evaluation');
  return {hits,fullFieldFailures,traceFieldFailures,maxFullField,maxTraceField};
}
