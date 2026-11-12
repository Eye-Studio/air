import test from 'node:test';
import assert from 'node:assert/strict';
import {boundLodRootDisplacement as bound} from '../engine/terrain/lod-transversality.mjs';
const base={heightErrorM:1,radialAbsSpeedMin:1,radialSign:1,tangentSpeedMax:0,terrainSlopeMax:0,parameterBudget:2};
test('normal incidence bounds displacement without claiming runtime or normal admission',()=>{
  const r=bound(base);assert.equal(r.kind,'transverse-bound');assert.ok(r.parameterError>=1&&r.parameterError<1.000000000001);
  assert.equal(r.runtimeAdmitted,false);
  assert.equal(bound({...base,heightErrorM:0,parameterBudget:0}).parameterError,0);
});
test('grazing, invalid and over-budget regions explicitly retain detailed fallback',()=>{
  assert.equal(bound({...base,radialAbsSpeedMin:.1,tangentSpeedMax:1,terrainSlopeMax:.1}).reason,'grazing-or-unbounded');
  assert.equal(bound({...base,radialAbsSpeedMin:.01}).reason,'parameter-budget');
  assert.equal(bound({...base,radialSign:0}).reason,'invalid-bound');
  for(const heightErrorM of [-1,NaN,Infinity])assert.equal(bound({...base,heightErrorM}).reason,'invalid-bound');
  assert.equal(bound({...base,terrainSlopeMax:Number.MAX_VALUE,tangentSpeedMax:2}).kind,'fallback');
  assert.equal(bound({...base,radialAbsSpeedMin:Number.MIN_VALUE,heightErrorM:1}).kind,'fallback');
});
test('analytic plane families fit conservative whole-bracket derivative bounds',()=>{
  let cases=0;
  for(const radial of [.25,.5,1,2])for(const tangent of [0,.125,.5,1])
    for(const slope of [0,.125,.25])for(const error of [.001,.1,1])for(const radialSign of [-1,1]){
      const lower=radial-slope*tangent;
      const r=bound({heightErrorM:error,radialAbsSpeedMin:radial,radialSign,tangentSpeedMax:tangent,terrainSlopeMax:slope,parameterBudget:1e6});
      if(lower<=0){assert.equal(r.kind,'fallback');continue;}
      assert.equal(r.kind,'transverse-bound');
      for(const actualSlope of [-slope,0,slope]){
        const derivative=radialSign*radial-actualSlope*tangent;
        assert.ok(error/Math.abs(derivative)<=r.parameterError);cases++;
      }
    }
  assert.ok(cases>300);
});
