import test from 'node:test';
import assert from 'node:assert/strict';
import {selectDepthWitnessPixels,depthWitnessRay} from '../tools/conforming-depth-field-witnesses.mjs';

test('witness selection is bounded, deterministic and distinguishes negative sentinels',()=>{
  const a=[1,1,1,1,1,-1,-1,-1,-1,-1],b=[2,4,3,4,1,1,1,1,1,1];
  const r=selectDepthWitnessPixels(a,b,10,1);assert.equal(r.length,8);
  assert.deepEqual(r.map(x=>x.index),[1,3,2,0,5,6,7,8]);
  assert.throws(()=>selectDepthWitnessPixels([NaN],[1],1,1));
});
test('F64 pinhole mathematical model uses recorded axes and rejects unsupported lens/sample modes',()=>{
  const w=new Float32Array(124);w[7]=90;w[74]=1;w[76]=1;w[81]=1;
  assert.deepEqual(depthWitnessRay(w,0,0,1,1),[0,0,1]);
  const r=depthWitnessRay(w,1,0,3,1);assert.deepEqual(r,[0,0,1]);
  const left=depthWitnessRay(w,0,0,3,1);assert.ok(left[0]<0&&left[2]>0);
  w[107]=1;assert.throws(()=>depthWitnessRay(w,0,0,1,1));
});
