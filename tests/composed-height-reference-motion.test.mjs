import test from 'node:test';
import assert from 'node:assert/strict';
import {boundComposedHeightReferenceMotion as bound} from '../engine/world/composed-height-reference-motion.mjs';
const interval=(min,max=min)=>({min,max});
const part={status:'bounded',parameterDomain:interval(0,1)};
const height=(value,speed)=>({...part,referenceHeight:interval(value),referenceHeightSpeed:interval(speed)});
const weighted=(value,speed,w,ws)=>({...height(value,speed),referenceWeight:interval(w),referenceWeightSpeed:interval(ws)});
const base={parent:height(10,2),actor:weighted(30,3,.4,.1),camera:weighted(50,-2,.6,-.2),
  mask:{...part,referenceMask:interval(.7),referenceMaskSpeed:interval(.3)}};
const contains=(r,v)=>assert.ok(r.min<=v&&v<=r.max);
test('v4 chain uses original parent and all weight and mask derivative terms',()=>{
  const r=bound(base);assert.equal(r.status,'bounded');
  contains(r.referenceHeight,10+20*.4+40*.6*.7);
  contains(r.referenceHeightSpeed,2+(3-2)*.4+20*.1+(-2-2)*.6*.7+40*(-.2)*.7+40*.6*.3);
  assert.equal(r.runtimeAdmitted,false);assert.equal(r.sourceAuthenticated,false);
});
test('zero camera mask preserves actor mix even with large camera values',()=>{
  const r=bound({...base,mask:{...part,referenceMask:interval(0),referenceMaskSpeed:interval(0)}});
  contains(r.referenceHeight,18);contains(r.referenceHeightSpeed,4.4);
});
test('uncertain components, mismatched domains and out-of-domain weights fail closed',()=>{
  assert.equal(bound({...base,parent:{status:'unknown'}}).status,'unknown');
  assert.equal(bound({...base,camera:{...base.camera,parameterDomain:interval(0,2)}}).status,'unknown');
  assert.equal(bound({...base,actor:{...base.actor,referenceWeight:interval(0,1.01)}}).status,'unknown');
});
test('exact real opaque actor identity avoids repeated-parent interval dependency',()=>{
  const r=bound({...base,actor:weighted(30,3,1,0),
    mask:{...part,referenceMask:interval(0),referenceMaskSpeed:interval(0)}});
  assert.equal(r.referenceIdentity,'opaque-actor');
  assert.deepEqual(r.referenceHeight,interval(30));assert.deepEqual(r.referenceHeightSpeed,interval(3));
  const changing=bound({...base,actor:weighted(30,3,1,.1),
    mask:{...part,referenceMask:interval(0),referenceMaskSpeed:interval(0)}});
  assert.equal(changing.referenceIdentity,'full-polynomial');
});
test('near-opaque real mix keeps the small parent complement instead of duplicating parent range',()=>{
  const r=bound({...base,parent:{...height(350,0),referenceHeight:interval(300,400)},
    actor:{...weighted(350,0,1,0),referenceHeight:interval(350,350.001),referenceWeight:interval(1-1e-9,1)},
    mask:{...part,referenceMask:interval(0),referenceMaskSpeed:interval(0)}});
  assert.equal(r.status,'bounded');assert.ok(r.referenceHeight.max-r.referenceHeight.min<.001001);
  for(const p of [300,400])for(const a of [350,350.001])for(const w of [1-1e-9,1]){
    contains(r.referenceHeight,p+(a-p)*w);
  }
  assert.equal(r.runtimeAdmitted,false);
});
test('reference mix corners remain tight across the half-weight representation switch',()=>{
  const r=bound({...base,parent:{...height(350,0),referenceHeight:interval(330,350)},
    actor:{...weighted(342,0,.5,0),referenceWeight:interval(.49,.51)},
    mask:{...part,referenceMask:interval(0),referenceMaskSpeed:interval(0)}});
  assert.ok(r.referenceHeight.max-r.referenceHeight.min<10.25);
  for(const p of [330,340,350])for(const w of [.49,.5,.51])contains(r.referenceHeight,p+(342-p)*w);
});
