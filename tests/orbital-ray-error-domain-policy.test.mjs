import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceRayErrorDomains as step} from '../shaders/webgpu/orbital-ray-error-domains.mjs';

test('query contact budget is independent of an OPEN or large reference error',()=>{
  const s=step(.047,0,.00002,.00001,2,true);
  assert.equal(s.status,1);assert.equal(s.queryAdmissible,true);assert.equal(s.referenceState,1);
  assert.equal(s.referenceError,Math.fround(.047));
  const next=step(s.referenceError,s.referenceState,.00001,.00001,2,true);
  assert.equal(next.referenceState,1);assert.equal(next.referenceError,s.referenceError);
  assert.equal(next.queryAdmissible,true);
});

test('a bound crossing the next-step domain stays valid for this step and is not reset on the next',()=>{
  const s=step(.004,0,.00001,.0001,4,true);
  assert.equal(s.referenceState,0);assert.ok(s.referenceError>.005);assert.ok(s.queryAdmissible);
  const next=step(s.referenceError,s.referenceState,.00001,.0001,4,true);
  assert.equal(next.referenceState,1);assert.equal(next.referenceError,s.referenceError);
});

test('bounded recurrence rounds conservatively up, including exact zero and normal lower endpoint',()=>{
  for(const ref of [0,2**-126,1e-20,.000001,.001,.004,Math.fround(.005)])
    for(const event of [0,2**-126,.000001,.0001,Math.fround(.005)])for(const amp of [1,1.25,2,4,10]){
      const s=step(ref,0,.00001,event,amp,true),exact=Math.fround(event)+Math.fround(amp)*Math.fround(ref);
      assert.equal(s.referenceState,0);assert.ok(s.referenceError>=exact,'no downward rounding');
      assert.ok(s.referenceError<=exact+4*2**-23*Math.max(exact,2**-126),'no arbitrary bound padding');
    }
});

test('invalid numerical error, nonfinite input and unsupported subnormal operands never admit a query',()=>{
  for(const args of [[.001,0,.006,.0001,2,true],[.001,0,-.00001,.0001,2,true],
    [.001,2,.00001,.0001,2,true],[NaN,0,.00001,.0001,2,true],
    [2**-140,0,.00001,.0001,2,true],[.001,0,.00001,2**-140,2,true]]){
    const s=step(...args);assert.equal(s.status,0);assert.equal(s.queryAdmissible,false);
  }
});
