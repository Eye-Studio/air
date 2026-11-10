import assert from 'node:assert/strict';
import {decodeHalf} from '../dof-prefilter-gpu.mjs';
import {assertRegionalReliefPacket} from '../../engine/terrain/relief-source-capability.mjs';

const unit=v=>{const n=Math.hypot(...v);assert.ok(n>0&&Number.isFinite(n));return v.map(x=>x/n);};
const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
export function summarizeRegionalReflection({frame,relief,manifest,scratch,primaryHit,primaryColor,primaryMaterial}){
  assert.equal(assertRegionalReliefPacket(relief).hasFine,true);
  const count=frame[0]*frame[1],layouts=manifest.layouts;
  const member=(type,name)=>{const result=layouts[type]?.members.find(m=>m.name===name);assert.ok(result,`${type}.${name}`);return result.offset;};
  const stride=manifest.bytesPerPixel;assert.equal(stride,layouts.SpecularCompactPixel.stride);
  assert.equal(scratch.length,count*stride);assert.equal(primaryHit.length,count*16);
  assert.equal(primaryColor.length,count*8);assert.equal(primaryMaterial.length,count*8);
  const base=member('SpecularCompactPixel','base'),leaf=member('SpecularCompactPixel','leaf');
  const hit=leaf+member('SpecularContinuationLeaf','hit');
  const offsets={isSpecular:member('SpecularCompactPixel','isSpecular'),
    apply:base+member('SpecularStageBase','applyReflection'),fade:base+member('SpecularStageBase','reflectionFade'),
    mix:base+member('SpecularStageBase','mixFactor'),ro:leaf+member('SpecularContinuationLeaf','ro'),
    rd:leaf+member('SpecularContinuationLeaf','rd'),t:hit+member('Hit','t'),gravity:hit+member('Hit','isGravityBody')};
  const cam=Array.from(frame.slice(4,7)),center=Array.from(frame.slice(56,59));
  const up=unit(cam.map((v,i)=>v-center[i]));
  const result={spheres:0,active:0,hits:0,misses:0,fineHits:0,fineSupportHits:0};
  for(let i=0;i<count;i++){
    if(primaryHit.readFloatLE(i*16+12)>0&&decodeHalf(primaryMaterial.readUInt16LE(i*8+6))>=0
      &&decodeHalf(primaryColor.readUInt16LE(i*8+6))>=.01)result.spheres++;
    const at=i*stride,get=name=>scratch.readFloatLE(at+offsets[name]);
    if(get('isSpecular')<.5||get('apply')<.5)continue;
    assert.ok(Number.isFinite(get('mix'))&&get('mix')*get('fade')>0);
    const ro=[0,1,2].map(k=>scratch.readFloatLE(at+offsets.ro+k*4));
    const rd=[0,1,2].map(k=>scratch.readFloatLE(at+offsets.rd+k*4));
    assert.ok([...ro,...rd].every(Number.isFinite));assert.ok(Math.abs(Math.hypot(...rd)-1)<.01);
    result.active++;const t=get('t');assert.ok(Number.isFinite(t));
    if(t<0){result.misses++;continue;}result.hits++;
    if(get('gravity')<=.5)continue;result.fineHits++;
    const direction=unit(ro.map((v,k)=>up[k]*(frame[89]+frame[59])+v+rd[k]*t-cam[k]));
    const lat=Math.asin(Math.max(-1,Math.min(1,direction[1])))*180/Math.PI;
    const lon=Math.atan2(direction[0],direction[2])*180/Math.PI;
    let x=lon+180-relief[11]*5;x-=360*Math.floor(x/360);
    const y=90-relief[12]*5-lat;
    if(x>0&&x<10&&y>0&&y<10&&smooth(Math.min(x,10-x)/.5)*smooth(Math.min(y,10-y)/.5)>.1)
      result.fineSupportHits++;
  }
  return result;
}
