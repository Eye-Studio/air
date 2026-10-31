import test from 'node:test';
import assert from 'node:assert/strict';
import {boundPointFrameSegment as bound} from '../engine/terrain/point-frame-segment.mjs';
import {createPointHeightField,pointFieldFrameCoordinate} from '../engine/terrain/point-height-field.mjs';

function frame(renderOrigin=[0,0,0]){
  const data=new Float32Array(9*7).fill(100);
  const field=createPointHeightField(new Uint8Array(data.buffer),{width:9,height:7,grid:'PixelIsPoint',dataType:'float32-le',
    horizontalCrs:4326,verticalCrs:3855,units:'metres',origin:[37,23],step:[.001,-.001]},{blendCells:1});
  return field.frame({radius:6371000,bodyCenter:[0,0,0],renderOrigin});
}
const record=a=>({x:a[0],y:a[1],z:a[2]});
const at=(o,d,t)=>[o.x+d.x*t,o.y+d.y*t,o.z+d.z*t];
function scalarDerivative(f,p,d){
  const q=p.map((v,i)=>v-f[i]),dot=(a,k)=>a.reduce((sum,v,i)=>sum+v*f[k+i],0);
  const v=[d.x,d.y,d.z],x=dot(q,4),y=dot(q,8),z=f[3]+dot(q,12),xp=dot(v,4),yp=dot(v,8),zp=dot(v,12);
  const s=f[20],c=f[21],H=c*z-s*y,Hp=c*zp-s*yp,r=Math.hypot(H,x);
  const correction=x*x/(r+H),cp=(H*Hp+x*xp)/r-Hp;
  const a=y-s*correction,b=z+c*correction,ap=yp-s*cp,bp=zp+c*cp;
  return [(H*xp-x*Hp)/(H*H+x*x)*f[18],(b*ap-a*bp)/(a*a+b*b)*f[19]];
}
function witness(options){
  const out=bound(options);assert.ok(out,'test domain should be admissible');
  const {frame:f,origin:o,direction:d,tRange:[lo,hi]}=options;
  for(let i=0;i<=240;i++){
    const t=lo+(hi-lo)*i/240,p=at(o,d,t),coordinate=pointFieldFrameCoordinate(f,p),derivative=scalarDerivative(f,p,d);
    for(let k=0;k<2;k++){
      const axis=k?'y':'x',v=out.coordinate[axis],a=out.derivative[axis];
      assert.ok(coordinate[k]>=v[0]&&coordinate[k]<=v[1],`coordinate ${axis}`);
      assert.ok(derivative[k]>=a[0]-1e-12&&derivative[k]<=a[1]+1e-12,`derivative ${axis}`);
      const dt=.01,before=pointFieldFrameCoordinate(f,at(o,d,t-dt)),after=pointFieldFrameCoordinate(f,at(o,d,t+dt));
      const finiteDifference=(after[k]-before[k])/(2*dt);
      assert.ok(finiteDifference>=a[0]-2e-6&&finiteDifference<=a[1]+2e-6,'independent central-difference witness');
    }
  }
  assert.ok(Object.isFrozen(out)&&Object.isFrozen(out.coordinate)&&Object.isFrozen(out.derivative));
  assert.ok(Object.values(out.coordinate).every(Object.isFrozen)&&Object.values(out.derivative).every(Object.isFrozen));
  return out;
}

test('stored real field frame, dense value/derivative witnesses and reversed/nonunit directions',()=>{
  const f=frame(),anchor=Array.from(f.subarray(0,3));
  for(const velocity of [[.7,-1.3,.2],[-4,2,-.8],[0,0,0],[1e-3,-2e-3,.004]]){
    witness({frame:f,origin:record(anchor.map((v,i)=>v+[40,-20,100][i])),direction:record(velocity),tRange:[0,20]});
  }
});

test('rebased frames, anchor.w contribution, zero-crossing x and signed grid Y',()=>{
  for(const rebase of [[1e6,-3e6,2e6],[6370000,2000000,-4000000]]){
    const f=frame(rebase),o=record(Array.from(f.subarray(0,3))),d=record([1,-2,.5]);
    const out=witness({frame:f,origin:o,direction:d,tRange:[0,5]});
    const center=pointFieldFrameCoordinate(f,[o.x,o.y,o.z]);
    assert.ok(Math.abs(center[0]-f[16])<1e-10&&Math.abs(center[1]-f[17])<1e-10);
    assert.ok(out.coordinate.x.every(Number.isFinite));
  }
  const f=frame([0,0,0]);f.fill(0);f[3]=1000;f[4]=1;f[7]=9;f[9]=1;f[11]=7;f[14]=1;f[15]=1;
  f[16]=4;f[17]=3;f[18]=100;f[19]=-200;f[21]=1;f[28]=1;f[29]=3855;
  const out=witness({frame:f,origin:{x:-1,y:-2,z:0},direction:{x:1,y:2,z:0},tRange:[0,2]});
  assert.ok(out.coordinate.x[0]<4&&out.coordinate.x[1]>4);
  assert.ok(out.derivative.x[0]>0&&out.derivative.y[1]<0);
});

test('nonorthogonal stored f32 axes and singleton t ranges',()=>{
  const f=frame();f[4]+=2e-7;f[9]-=3e-7;f[14]+=1e-7;
  const origin=record(Array.from(f.subarray(0,3)).map((n,i)=>n+[10,20,50][i]));
  witness({frame:f,origin,direction:{x:1.1,y:-.4,z:.6},tRange:[1,1]});
});

test('uncertain or nonpositive H and latitude atan denominator return null',()=>{
  const f=frame();f.fill(0);f[3]=1000;f[4]=1;f[7]=9;f[9]=1;f[11]=7;f[14]=1;f[15]=1;
  f[18]=100;f[19]=-100;f[21]=1;f[28]=1;f[29]=3855;
  for(const z of [-1000,-1001])assert.equal(bound({frame:f,origin:{x:0,y:0,z},direction:{x:0,y:0,z:0},tRange:[0,1]}),null);
  assert.equal(bound({frame:f,origin:{x:0,y:0,z:0},direction:{x:0,y:0,z:-1001},tRange:[0,1]}),null);
  f[20]=1;f[21]=0;
  assert.equal(bound({frame:f,origin:{x:0,y:-10,z:-2000},direction:{x:0,y:0,z:0},tRange:[0,1]}),null);
});

test('strict finite/bounded inputs, malformed frames, no mutation and no accessors',()=>{
  const f=frame(),options={frame:f,origin:record(Array.from(f.subarray(0,3))),direction:{x:1,y:0,z:0},tRange:[0,1]};
  const saved=structuredClone(options);bound(options);assert.deepEqual(options,saved);
  const mutations=[o=>o.frame=new Float64Array(32),o=>o.frame[28]=0,o=>o.frame[3]=0,o=>o.frame[20]=2,
    o=>o.frame[7]=2,o=>o.frame[18]=0,o=>o.frame[19]=1e10,o=>o.frame[15]=50,o=>o.frame[0]=Infinity,
    o=>o.origin.x=NaN,o=>o.direction.y=1e13,o=>o.tRange=[-1,1],o=>o.tRange=[2,1],o=>o.tRange=[0,Infinity],
    o=>o.tRange=[0,1e13],o=>o.tRange=[0],o=>o.origin={x:0,y:0},
    o=>Object.defineProperty(o.origin,'x',{get(){assert.fail('getter executed');}})];
  for(const mutate of mutations){const o=structuredClone(saved);mutate(o);assert.throws(()=>bound(o));}
  if(typeof SharedArrayBuffer!=='undefined'){
    const shared=new Float32Array(new SharedArrayBuffer(128));shared.set(f);
    assert.throws(()=>bound({...options,frame:shared}),/Shared/);
  }
});
