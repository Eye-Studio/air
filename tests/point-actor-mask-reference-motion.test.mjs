import test from 'node:test';
import assert from 'node:assert/strict';
import {boundPointActorMaskReferenceMotion as bound} from '../engine/world/point-actor-mask-reference-motion.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildPlanetHeightEnvelopes} from '../engine/world/planet-height-envelope.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const p=x=>({min:x,max:x});
const included=(r,v)=>assert.ok(r.min<=v&&v<=r.max,`${v} outside [${r.min},${r.max}]`);
function input(){return {frame:new Float32Array([0,0,0,100000,1,0,0,5,0,1,0,5,0,0,1,1,
  2,2,1000,-1000,0,1,0,0,0,0,0,0,1,3855,0,0]),origin:[300,-20,0],
  direction:[1,Math.fround(-.1),Math.fround(.1)],t0:0,t1:10,version:4,moatCells:2};}

test('reference moat mask bounds axis, corner, zero-distance and saturation rates',()=>{
  let samples=0;
  for(const ox of [50,200,300,390,10000])for(const oy of [-20,-300]){
    const args={...input(),origin:[ox,oy,0]},r=bound(args);
    assert.equal(r.status,'bounded');
    for(let k=0;k<=100;k++){
      const t=k/10,[dx,dy,dz]=args.direction,x=ox+dx*t,y=oy+dy*t,z=100000+dz*t;
      const horizontal=Math.hypot(x,z),dh=(x*dx+z*dz)/horizontal;
      const cx=2+Math.atan2(x,z)*1000,cy=2-Math.atan2(y,horizontal)*1000;
      const vx=(z*dx-x*dz)/(x*x+z*z)*1000,vy=-(horizontal*dy-y*dh)/(horizontal*horizontal+y*y)*1000;
      const axis=(v,s)=>{
        const outside=Math.max(-v,v-4,0);
        return [Math.min(2,outside),outside>0&&outside<2?(v<0?-s:s):0];
      };
      const [a,da]=axis(cx,vx),[b,db]=axis(cy,vy),distance=Math.hypot(a,b);
      const q=Math.min(1,distance/2),mask=q*q*(3-2*q);
      const speed=distance>0&&q<1?6*q*(1-q)/2*(a*da+b*db)/distance:0;
      included(r.referenceMask,mask);included(r.referenceMaskSpeed,speed);samples++;
    }
    assert.equal(r.gpuCertified,false);assert.equal(r.runtimeAdmitted,false);
  }
  assert.equal(samples,1010);
});

test('inside/capped masks remain exact and zero velocity cannot create a singular division',()=>{
  const inside=bound({...input(),origin:[50,-20,0]});
  assert.deepEqual(inside.referenceMask,p(0));assert.deepEqual(inside.referenceMaskSpeed,p(0));
  const far=bound({...input(),origin:[10000,-20,0]});
  assert.deepEqual(far.referenceMask,p(1));assert.deepEqual(far.referenceMaskSpeed,p(0));
  assert.ok(far.gpuMask.mask.max>1,'Rounded GPU mask must not be clipped to the exact reference plateau');
  assert.equal(far.gpuMask.compositionAdmissible,false);
  const staticMask=bound({...input(),direction:[0,0,0]});
  assert.equal(staticMask.status,'bounded');included(staticMask.referenceMaskSpeed,0);
});

test('captured v4 actor frame and moat use the same retained source snapshot',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const bytes=e.blob(e.archive.cases.attribution.files['probe/global-relief.bin']);
  const packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  assert.equal(packet[0],4);
  const model=buildPlanetHeightEnvelopes(packet),f=model.frames.actor;
  const origin=[0,1,2].map(i=>Math.fround(f[i]+20*f[4+i]+30*f[8+i]));
  const direction=[0,1,2].map(i=>Math.fround(.1*f[4+i]+.02*f[8+i]));
  const r=bound({frame:new Float32Array(f),origin,direction,t0:1,t1:2,version:packet[0],moatCells:packet[packet[15]+38]});
  assert.equal(r.status,'bounded');assert.deepEqual(r.referenceMask,p(0));
  assert.deepEqual(r.referenceMaskSpeed,p(0));assert.equal(r.gpuCertified,false);
});

test('v4 mask source contract remains pinned',()=>{
  const code=readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
  const start=code.indexOf('fn globalReliefPointActorMask('),end=code.indexOf('\n}',start)+2;
  assert.ok(start>=0&&end>start);
  assert.equal(createHash('sha256').update(code.slice(start,end)).digest('hex'),
    '45401e1f89c4e6cd7174524fa5aa8f314edc4c93bde9869e8b17960ce575bbd5');
});

test('raw angle uncertainty and invalid moat metadata remain unknown',()=>{
  for(const args of [{...input(),origin:[-1,0,0]},{...input(),moatCells:0},
    {...input(),moatCells:65},{...input(),stablePointAngles:true},
    {...input(),version:3},{...input(),version:undefined}])assert.equal(bound(args).status,'unknown');
});
test('reference-only mask retains unknown GPU mask without changing default refusal',()=>{
  const args={...input(),origin:[-1,0,0]};
  assert.equal(bound(args).status,'unknown');
  const r=bound({...args,referenceOnly:true});
  assert.equal(r.status,'bounded');assert.equal(r.referenceOnly,true);
  assert.equal(r.gpuMask.status,'unknown');assert.equal(r.runtimeAdmitted,false);
  assert.throws(()=>bound({...args,referenceOnly:1}),TypeError);
});
