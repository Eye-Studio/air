import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundPointReferenceCoordinateMotion} from '../engine/world/point-reference-coordinate-motion.mjs';
import {boundWeightedPointCorrectionReference as bound} from '../engine/world/weighted-point-correction-reference.mjs';
const p=x=>({min:x,max:x});
const contains=(b,x)=>assert.ok(b.min<=x&&x<=b.max,`${x} outside ${JSON.stringify(b)}`);
function input(origin=[-20,200,0],direction=[1,0,0],t1=40){
  const frame=new Float32Array([0,0,0,100000,1,0,0,5,0,1,0,5,0,0,1,1,
    0,0,1000,1000,0,1,0,0,0,0,0,0,1,3855,0,0]);
  const data=Float32Array.from({length:25},(_,i)=>10+2*(i%5)+3*Math.floor(i/5));
  const args={grid:buildHeightEnvelope({data,width:5,height:5}),frame,origin,direction,t0:0,t1};
  const motion=boundPointReferenceCoordinateMotion(args);
  return {...args,parent:{status:'bounded',referenceHeight:p(5),referenceHeightSpeed:p(0),parameterDomain:motion.parameterDomain}};
}
function oracle(args,t){
  const [a,b,c]=args.origin.map((v,i)=>v+args.direction[i]*t),[dx,dy,dz]=args.direction;
  const z=100000+c,r=Math.hypot(a,z),dr=(a*dx+z*dz)/r;
  const x=Math.atan2(a,z)*1000,y=Math.atan2(b,r)*1000;
  const vx=(z*dx-a*dz)/(a*a+z*z)*1000,vy=(r*dy-b*dr)/(r*r+b*b)*1000;
  if(x<0||x>4||y<0||y>4)return [0,0];
  const axis=(v,s)=>{
    const edge=Math.min(v,4-v),u=Math.max(0,Math.min(1,edge));
    return [u*u*(3-2*u),u===0||u===1?0:6*u*(1-u)*(v<=2?s:-s)];
  };
  const [wx,sx]=axis(x,vx),[wy,sy]=axis(y,vy),h=10+2*x+3*y;
  return [(h-5)*wx*wy,(2*vx+3*vy)*wx*wy+(h-5)*(sx*wy+wx*sy)];
}

test('plane and smoothstep correction includes support crossings on all edges/corners',()=>{
  for(const origin of [[-20,200,0],[380,200,0],[200,-20,0],[200,380,0],[-20,-20,0],[380,380,0]]){
    const direction=origin.map((v,i)=>i===2?0:v===380?1:v===-20?1:0);
    const args=input(origin,direction,80),r=bound(args);
    assert.equal(r.status,'bounded');
    for(let i=0;i<=200;i++){
      const [value,speed]=oracle(args,args.t1*i/200);
      contains(r.referenceCorrection,value);contains(r.referenceCorrectionSpeed,speed);
    }
    assert.equal(r.gpuCertified,false);assert.equal(r.runtimeAdmitted,false);
  }
});

test('outside is exact zero after metadata validation, GPU unknown remains separate',()=>{
  const args=input([-1000,200,0],[1,0,0],10),r=bound(args);
  assert.equal(r.status,'bounded');assert.deepEqual(r.referenceCorrection,p(0));assert.deepEqual(r.referenceCorrectionSpeed,p(0));
  const crossing=bound(input());assert.equal(crossing.status,'bounded');assert.equal(crossing.gpuSample.status,'unknown');
  const periodic=buildHeightEnvelope({data:new Float32Array(25),width:5,height:5,periodicX:true});
  assert.equal(bound({...args,grid:periodic}).status,'unknown');
});

test('parent domains, physical heights, metadata and budget fail closed without mutation',()=>{
  const args=input([150,200,0],[1,0,0],100),before=structuredClone({...args,grid:null});
  assert.equal(bound(args).status,'bounded');
  for(const change of [{parent:{...args.parent,status:'unknown'}},
    {parent:{...args.parent,parameterDomain:p(0)}},{maxCells:0},{maxCells:1},
    {grid:buildHeightEnvelope({data:new Float32Array(25).fill(13000),width:5,height:5})}])
    assert.equal(bound({...args,...change}).status,'unknown');
  assert.deepEqual({...args,grid:null},before);
  const r=bound(args);assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.referenceCorrection));
});
