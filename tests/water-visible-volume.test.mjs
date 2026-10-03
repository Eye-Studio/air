import test from 'node:test';
import assert from 'node:assert/strict';
import { encloseLiquidVisibleVolume } from '../native/tools/liquid-visible-volume.mjs';
import { isolatedPoly6Occupancy } from '../engine/water/poly6-occupancy.mjs';
import { inspectVisibleVolumeResult } from '../native/tools/inspect-liquid-visible-volume.mjs';

function field(values,{step=[1,1,1],origin=[0,0,0],iso=.5}={}) {
  const result=new Float32Array(64);result.set([1,1,2,2,2,iso]);result.set(origin,8);result.set(step,12);
  values.forEach((v,i)=>{result[32+i*4]=v;});return result;
}
test('visible volume encloses an independent plane cut, not its scalar integral',()=>{
  const f=field([0,1,0,1,0,1,0,1],{step:[2,3,4],iso:.25});
  const r=encloseLiquidVisibleVolume(f,{absoluteToleranceM3:1e-9});
  assert.ok(r.converged);assert.ok(r.lowerVolumeM3<=18&&r.upperVolumeM3>=18);
  assert.ok(r.uncertaintyM3<=1e-9);
});
test('signed scalar fields allow zero and negative iso without shifting node values',()=>{
  const r=encloseLiquidVisibleVolume(field([-1,1,-1,1,-1,1,-1,1],{iso:0}),{absoluteToleranceM3:1e-6});
  assert.ok(r.lowerVolumeM3 <= .5 && r.upperVolumeM3 >= .5);
  const n=encloseLiquidVisibleVolume(field([-1,1,-1,1,-1,1,-1,1],{iso:-.5}),{absoluteToleranceM3:1e-6});
  assert.ok(n.lowerVolumeM3 <= .75 && n.upperVolumeM3 >= .75);
});

test('empty, iso-equal plateau and full fields have exact occupancy decisions',()=>{
  for (const v of [0,.25,.5]) {
    const r=encloseLiquidVisibleVolume(field(Array(8).fill(v)));
    assert.equal(r.lowerVolumeM3,0);assert.ok(r.upperVolumeM3<=Number.MIN_VALUE);
  }
  const r=encloseLiquidVisibleVolume(field(Array(8).fill(1),{step:[2,3,4]}));
  assert.ok(r.lowerVolumeM3<=24&&r.upperVolumeM3>=24);assert.ok(r.converged);
});
test('work exhaustion returns honest unresolved bounds rather than an accepted estimate',()=>{
  const r=encloseLiquidVisibleVolume(field([0,1,0,0,0,0,0,0]),{absoluteToleranceM3:1e-15,maxRefinements:1});
  assert.equal(r.converged,false);assert.equal(r.limitedReason,'refinements');assert.ok(r.uncertaintyM3>1e-15);
});
test('nonlinear bilinear and trilinear occupied volumes enclose analytic product distributions',()=>{
  for (const [values,iso,dimension] of [[[0,0,0,1,0,0,0,1],.25,2],[[0,0,0,0,0,0,0,1],.125,3]]) {
    const log=Math.log(iso),expected=1-iso*(1-log+(dimension===3 ? log*log/2 : 0));
    const r=encloseLiquidVisibleVolume(field(values,{iso}),{absoluteToleranceM3:.01});
    assert.ok(r.converged);assert.ok(r.lowerVolumeM3<=expected&&r.upperVolumeM3>=expected);
  }
});
test('visible volume uses the actual split-f32 lattice and rejects collapse/capacity',()=>{
  const f=field(Array(8).fill(1),{origin:[4095,0,0],step:[.1,.2,.3]});
  const exact=(Math.fround(f[8]+f[12])-f[8])*f[13]*f[14];
  const r=encloseLiquidVisibleVolume(f);
  assert.ok(r.lowerVolumeM3<=exact&&r.upperVolumeM3>=exact);
  assert.throws(()=>encloseLiquidVisibleVolume(field(Array(8).fill(1),{origin:[4096,0,0],step:[1e-5,1,1]})),/collapse/);
  const short=field(Array(8).fill(0));short[2]=3;
  assert.throws(()=>encloseLiquidVisibleVolume(short),/capacity/);
});

test('normalized Poly6 at iso .5 cannot preserve isolated droplet volume at any support',()=>{
  const settings={particleVolumeM3:.008**3,supportM:.016,isoLevel:.5};
  const authored=isolatedPoly6Occupancy(settings);
  assert.equal(authored.visibleVolumeM3,0);assert.ok(authored.peak<.5);
  const optimum=isolatedPoly6Occupancy({...settings,supportM:authored.optimalSupportM});
  assert.ok(Math.abs(optimum.visibleFraction-authored.maximumFraction)<1e-14);
  assert.ok(authored.maximumFraction<.75);
  for (let i=1;i<=100;i++) {
    const r=isolatedPoly6Occupancy({...settings,supportM:authored.optimalSupportM*i/25});
    assert.ok(r.visibleFraction<=authored.maximumFraction+1e-14);
  }
});

test('analytic Poly6 occupancy scales by length cubed and rejects malformed inputs',()=>{
  const settings={particleVolumeM3:1e-6,supportM:.01,isoLevel:.25};
  const a=isolatedPoly6Occupancy(settings),b=isolatedPoly6Occupancy({...settings,particleVolumeM3:8e-6,supportM:.02});
  assert.ok(Math.abs(b.visibleVolumeM3-8*a.visibleVolumeM3)<1e-18);
  assert.throws(()=>isolatedPoly6Occupancy({...settings,isoLevel:0}));
  assert.throws(()=>isolatedPoly6Occupancy({...settings,particleVolumeM3:NaN}));
});
test('analytic Poly6 remains stable near the threshold and avoids intermediate overflow',()=>{
  const coefficient=315/(64*Math.PI);
  const near=isolatedPoly6Occupancy({particleVolumeM3:1,supportM:1,isoLevel:coefficient*(1-Number.EPSILON/2)});
  assert.ok(near.radiusM>0&&near.visibleVolumeM3>0);
  const deficit=(coefficient-coefficient*(1-Number.EPSILON/2))/coefficient;
  assert.ok(near.radiusM**2>=deficit/3*(1-Number.EPSILON));
  assert.ok(near.radiusM**2<=deficit/(3*(1-deficit))*(1+Number.EPSILON));
  const large=isolatedPoly6Occupancy({particleVolumeM3:1e308,supportM:1e103,isoLevel:1});
  assert.ok(Math.abs(large.peak/(coefficient*.1)-1)<1e-14);assert.equal(large.visibleVolumeM3,0);
  const highIso=isolatedPoly6Occupancy({particleVolumeM3:1,supportM:1,isoLevel:1e308});
  assert.ok(highIso.maximumFraction>0&&highIso.maximumFraction<1e-308);
});
test('visible-volume report rejects failed/incomplete GPU publication and null payloads',()=>{
  const record={name:'full',actual:[...field(Array(8).fill(1))],status:[0,8,0,0]};
  const result=inspectVisibleVolumeResult(record,{targetVolumeM3:1});
  assert.ok(result.visibleFractionLower<=1&&result.visibleFractionUpper>=1);
  assert.throws(()=>inspectVisibleVolumeResult({...record,status:[1,8,0,0]}),/successful/);
  assert.throws(()=>inspectVisibleVolumeResult({...record,status:[0,7,0,0]}),/incomplete/);
  const actual=[...record.actual];actual[32]=null;
  assert.throws(()=>inspectVisibleVolumeResult({...record,actual}),/successful/);
  assert.throws(()=>inspectVisibleVolumeResult(record,{targetVolumeM3:0}),/positive/);
});
