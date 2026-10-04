import test from 'node:test';
import assert from 'node:assert/strict';
import { createMassCapDrop, massCapVolume, sampleMassCapDrop, packMassCapDropInput,validateMassCapGpuRecord } from '../engine/water/mass-cap-drop.mjs';

const f32=Math.fround;
const volume=.008**3;

test('free isolated drop has mass-equivalent sphere radius and full volume',()=>{
  const drop=createMassCapDrop({volumeM3:volume,center:[0,f32(.1),0]});
  assert.equal(drop.radiusM,drop.freeRadiusM);
  assert.ok(Math.abs(drop.actualVolumeM3/drop.targetVolumeM3-1)<1e-14);
});

test('floor-contact cap preserves mass rather than clipping away a fixed-radius sphere',()=>{
  for(const height of [0,.001,.0032,.004,.006]){
    const drop=createMassCapDrop({volumeM3:volume,center:[0,f32(height),0]});
    assert.ok(Math.abs(drop.actualVolumeM3/drop.targetVolumeM3-1)<1e-14);
    assert.ok(drop.radiusM<=2*drop.freeRadiusM);
    if(height<drop.freeRadiusM)assert.ok(drop.radiusM>drop.freeRadiusM);
    assert.ok(sampleMassCapDrop(drop,[0,-.001,0])<0);
  }
  const half=createMassCapDrop({volumeM3:volume,center:[0,0,0]});
  assert.ok(Math.abs(half.radiusM/half.freeRadiusM-Math.cbrt(2))<1e-14);
});

test('subcell translation never erases analytic drop interior',()=>{
  for(const phase of [0,.25,.5,.75]){
    const drop=createMassCapDrop({volumeM3:volume,center:[f32(phase*.008),f32(.012),f32(phase*.008)]});
    assert.ok(sampleMassCapDrop(drop,drop.center)>0);
    assert.ok(Math.abs(drop.actualVolumeM3/drop.targetVolumeM3-1)<1e-14);
  }
});

test('height and volume ranges remain stable from micron drops to bounded large drops',()=>{
  for(const v of [1e-18,volume,.01,.5]){
    for(const y of [0,.001,1]){
      const drop=createMassCapDrop({volumeM3:v,center:[0,f32(y),0]});
      assert.ok(Math.abs(drop.actualVolumeM3/drop.targetVolumeM3-1)<1e-13);
    }
  }
});

test('drop records and canonical GPU input are immutable and explicit',()=>{
  const center=[0,f32(.0032),0];
  const drop=createMassCapDrop({volumeM3:volume,center});center[0]=1;
  assert.equal(drop.center[0],0);assert.ok(Object.isFrozen(drop.center));
  const input=packMassCapDropInput(drop);
  assert.equal(input.byteLength,32);assert.equal(input[4],drop.targetVolumeM3);
  assert.deepEqual(Array.from(input.slice(5)),[0,0,0]);
});

test('invalid or below-floor particles are rejected, not inflated into phantom water',()=>{
  for(const v of [NaN,Infinity,0,-1,1e-25,1])assert.throws(()=>createMassCapDrop({volumeM3:v,center:[0,0,0]}));
  assert.throws(()=>createMassCapDrop({volumeM3:volume,center:[0,-.001,0]}));
  assert.throws(()=>createMassCapDrop({volumeM3:volume,center:[0,.1,0]}));
  assert.throws(()=>createMassCapDrop({volumeM3:volume,center:[,0,0]}));
  assert.throws(()=>createMassCapDrop({volumeM3:volume,center:[0,0,0],floorY:NaN}));
  assert.throws(()=>massCapVolume(0,0));
  assert.throws(()=>sampleMassCapDrop({},[NaN,0,0]));
  assert.throws(()=>sampleMassCapDrop({},[,0,0]));
});

test('GPU packet validation rejects corrupted volume, error, radius and validity lanes',()=>{
  const drop=createMassCapDrop({volumeM3:volume,center:[0,f32(.0032),0]});
  const radius=f32(drop.radiusM),achieved=f32(massCapVolume(radius,drop.height));
  const good=new Float32Array([radius,achieved,Math.abs(achieved/drop.targetVolumeM3-1),1]);
  assert.doesNotThrow(()=>validateMassCapGpuRecord(drop,good));
  for(const [lane,value] of [[0,0],[1,0],[2,1],[3,0]]){
    const bad=good.slice();bad[lane]=value;assert.throws(()=>validateMassCapGpuRecord(drop,bad));
  }
});
