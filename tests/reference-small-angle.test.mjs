import test from 'node:test';
import assert from 'node:assert/strict';
import {boundReferenceSmallAtan as atan,boundReferenceSmallAngle as angle} from '../engine/world/reference-small-angle.mjs';
const p=x=>({min:x,max:x});
test('outward alternating series encloses independent atan controls across zero',()=>{
  for(let i=-100;i<=100;i++){
    const x=i/200,r=atan(p(x)),v=Math.atan(x);
    assert.ok(r.min<=v&&v<=r.max);
  }
  const r=angle({min:-2.8140537122745e-10,max:1.2656057535309628e-8},
    {min:.9204878211021423,max:.9205234050750732});
  for(const y of [-2.8140537122745e-10,0,1.2656057535309628e-8])
    for(const x of [.9204878211021423,.9205234050750732]){
      const v=Math.atan2(y,x);assert.ok(r.min<=v&&v<=r.max);
    }
});
test('ratio-domain and branch-cut refusals remain explicit',()=>{
  assert.throws(()=>atan(p(.50001)),RangeError);
  assert.throws(()=>angle(p(0),{min:-1,max:1}),RangeError);
  assert.throws(()=>angle(p(1),p(1)),RangeError);
});
