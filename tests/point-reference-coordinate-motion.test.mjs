import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {boundPointReferenceCoordinateMotion as bound} from '../engine/world/point-reference-coordinate-motion.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildPlanetHeightEnvelopes} from '../engine/world/planet-height-envelope.mjs';

function frame(){return new Float32Array([0,0,0,100000,1,0,0,5,0,1,0,5,0,0,1,1,
  2,2,1000,-1000,0,1,0,0,0,0,0,0,1,3855,0,0]);}
const vector=v=>v.map(Math.fround);
const input=()=>({frame:frame(),origin:[1000,2000,1000],direction:vector([.3,-.4,.2]),t0:.01,t1:100});

test('reference coordinate speeds enclose independent spherical formulas on an orthogonal frame',()=>{
  const args=input(),r=bound(args);assert.equal(r.kind,'point-reference-coordinate-motion');
  for(let i=0;i<=100;i++){
    const t=r.parameterDomain.min+(r.parameterDomain.max-r.parameterDomain.min)*i/100;
    const [dx,dy,dz]=args.direction;
    const x=args.origin[0]+dx*t,y=args.origin[1]+dy*t,z=100000+args.origin[2]+dz*t;
    const horizontal=Math.hypot(x,z),horizontalSpeed=(x*dx+z*dz)/horizontal;
    const longitude=(z*dx-x*dz)/(x*x+z*z)*1000;
    const latitude=(horizontal*dy-y*horizontalSpeed)/(horizontal*horizontal+y*y)*-1000;
    assert.ok(r.xSpeed.min<=longitude&&longitude<=r.xSpeed.max);
    assert.ok(r.ySpeed.min<=latitude&&latitude<=r.ySpeed.max);
  }
  assert.equal(r.gpuCertified,false);assert.equal(r.runtimeAdmitted,false);
  assert.ok(r.parameterDomain.min<args.t0);
});

test('reference derivative does not promote the GPU atan2 zero-domain refusal',()=>{
  const args={...input(),origin:[-1,0,0],direction:vector([1,.1,.2]),t0:0,t1:2};
  const r=bound(args);assert.equal(r.kind,'point-reference-coordinate-motion');
  assert.equal(r.gpuCoordinateStatus,'unknown');assert.match(r.gpuCoordinateReason,/crosses zero/);
  assert.equal(r.gpuCertified,false);assert.equal(r.runtimeAdmitted,false);
});

test('unsupported domains and a different angle graph cannot issue canonical reference speeds',()=>{
  for(const args of [{...input(),stablePointAngles:true},{...input(),origin:[0,0,-200000]},
    {...input(),direction:[1/3,0,0]},{...input(),frame:new Float32Array(3)}])assert.equal(bound(args).kind,'fallback');
  if(typeof SharedArrayBuffer!=='undefined'){
    const shared=new Float32Array(new SharedArrayBuffer(128));shared.set(frame());
    assert.equal(bound({...input(),frame:shared}).kind,'fallback');
  }
});

test('packed ray getters are snapshotted before validation and reference evaluation',()=>{
  let reads=0;const args=input();
  Object.defineProperty(args.origin,0,{get(){return reads++===0?1000:NaN;}});
  assert.equal(bound(args).kind,'point-reference-coordinate-motion');assert.equal(reads,1);
});

test('reference derivative remains tied to the exact canonical point coordinate expression',()=>{
  const source=readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
  const start=source.indexOf('fn pointHeightCoordinate('),end=source.indexOf('\n}',start)+2;
  assert.ok(start>=0&&end>start);
  assert.equal(createHash('sha256').update(source.slice(start,end)).digest('hex'),
    '4d891cc932670dfb3b16fb77608249fd586c8bbda06323618f89c306bb6c62b5');
});

test('captured rotated actor/camera frames enclose independently evaluated coordinate rates',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const r=loadRocketEvidence(new URL('../docs/evidence/radial-gpu-bounds-20261112/',import.meta.url),[]);
  const bytes=e.blob(e.archive.cases.attribution.files['probe/global-relief.bin']);
  const model=buildPlanetHeightEnvelopes(new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)));
  const contexts=JSON.parse(r.blob(r.archive.cases.radial.files['probe/contexts.json']))
    .filter(c=>c.cohort==='real'&&c.t1===100).slice(0,6);
  let samples=0;
  for(const f of Object.values(model.frames))for(const c of contexts){
    const args={frame:new Float32Array(f),origin:c.origin,direction:c.direction,t0:c.t0,t1:c.t1};
    const result=bound(args);assert.equal(result.kind,'point-reference-coordinate-motion');
    for(let k=0;k<=10;k++){
      const t=result.parameterDomain.min+(result.parameterDomain.max-result.parameterDomain.min)*k/10;
      const q=c.origin.map((x,i)=>x+c.direction[i]*t-f[i]);
      const dot=(v,at)=>v.reduce((sum,x,i)=>sum+x*f[at+i],0);
      const x=dot(q,4),y=dot(q,8),z=f[3]+dot(q,12);
      const dx=dot(c.direction,4),dy=dot(c.direction,8),dz=dot(c.direction,12);
      const s=f[20],cos=f[21],h=cos*z-s*y,dh=cos*dz-s*dy,norm=Math.hypot(h,x);
      const dn=(h*dh+x*dx)/norm,den=norm+h,correction=x*x/den;
      const dc=(2*x*dx*den-x*x*(dn+dh))/(den*den);
      const a=y-s*correction,b=z+cos*correction;
      const vx=(h*dx-x*dh)/(h*h+x*x)*f[18];
      const vy=(b*(dy-s*dc)-a*(dz+cos*dc))/(a*a+b*b)*f[19];
      assert.ok(result.xSpeed.min<=vx&&vx<=result.xSpeed.max);
      assert.ok(result.ySpeed.min<=vy&&vy<=result.ySpeed.max);samples++;
    }
  }
  assert.equal(samples,132);
});
