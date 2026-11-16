import test from 'node:test';
import assert from 'node:assert/strict';
import {boundTriangleReferenceCoordinates as bound} from '../engine/world/triangle-reference-coordinate-envelope.mjs';
import {pointFieldFrameCoordinate} from '../engine/terrain/point-height-field.mjs';

function input(){
  const frame=new Float32Array(32);
  frame.set([0,0,100000,100000,1,0,0,9,0,1,0,9,0,0,1,1,
    4.25,4.25,100,-100,0,1,0,0,0,0,0,0,1,3855,0,0]);
  return {frame,vertices:[[-1,-1,100002],[1,-1,100002],[0,1,100002]],
    cameraPosition:[0,0,100000],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:0};
}
const inside=(b,x)=>assert.ok(b.min<=x&&x<=b.max,`${x} outside [${b.min},${b.max}]`);

test('analytic constant-position control contains exact coordinates and radial altitude',()=>{
  const args=input();args.vertices=Array.from({length:3},()=>[0,0,100002]);
  const r=bound(args);assert.equal(r.status,'bounded');
  inside(r.coordinates.x,4.25);inside(r.coordinates.y,4.25);inside(r.altitude,2);
  assert.deepEqual(r.cell,{x:4,y:4});assert.equal(r.actorPlateau,true);assert.equal(r.actorMaskZero,true);
  for(const key of ['gpuCertified','runtimeAdmitted','mathAtan2AgreementProven','wgslAgreementProven','interpolationErrorCertified','clearanceCertified'])assert.equal(r[key],false);
});

test('barycentric samples are sanity checks, not the enclosure proof',()=>{
  const args=input(),r=bound(args);assert.equal(r.status,'bounded');
  let count=0;
  for(let i=0;i<=16;i++)for(let j=0;j<=16-i;j++){
    const weights=[i/16,j/16,1-(i+j)/16];
    const position=[0,1,2].map(k=>args.vertices.reduce((sum,v,n)=>sum+weights[n]*v[k],0));
    const c=pointFieldFrameCoordinate(args.frame,position);
    inside(r.coordinates.x,c[0]);inside(r.coordinates.y,c[1]);
    const h=position[2]-100000,tt=position[0]**2+position[1]**2;
    inside(r.altitude,(h*(200000+h)+tt)/(Math.sqrt((100000+h)**2+tt)+100000));count++;
  }
  assert.equal(count,153);
});

test('cross-cell and non-plateau triangles remain unknown',()=>{
  const cross=input();cross.frame[16]=4;
  assert.match(bound(cross).reason,/Single source cell/);
  const edge=input();edge.frame[16]=.5;
  assert.match(bound(edge).reason,/plateau/);
  const projection=input();projection.vertices=projection.vertices.map(p=>[p[0],p[1],-1]);
  assert.match(bound(projection).reason,/projection/);
  const angle=input();angle.vertices=angle.vertices.map(p=>[100000,p[1],100002]);
  assert.match(bound(angle).reason,/ratio/);
});

test('F64 vertices are not silently rounded to uploaded F32 coordinates',()=>{
  const args=input(),z=100002+1/1024;
  assert.notEqual(Math.fround(z),z);
  args.vertices=Array.from({length:3},()=>[0,0,z]);
  const r=bound(args);assert.equal(r.status,'bounded');inside(r.altitude,z-100000);
  assert.ok(r.altitude.min>2);
});

test('invalid inputs and unsupported radial normalization cannot certify',()=>{
  for(const change of [{vertices:[[0,0,0]]},{bodyRadius:NaN},{cameraHeight:Infinity},
    {cameraPosition:[0,0,0]},{frame:new Float32Array(2)},
    {vertices:[[0,0,NaN],[0,0,0],[1,1,1]]}])assert.equal(bound({...input(),...change}).status,'unknown');
  if(typeof SharedArrayBuffer!=='undefined'){
    const args=input(),frame=new Float32Array(new SharedArrayBuffer(128));frame.set(args.frame);
    assert.equal(bound({...args,frame}).status,'unknown');
  }
});

test('result owns deeply frozen interval data and never mutates inputs',()=>{
  const args=input(),before=structuredClone(args),r=bound(args);
  assert.deepEqual(args,before);const saved=structuredClone(r);
  args.frame.fill(0);args.vertices[0].fill(0);args.cameraPosition.fill(0);
  assert.deepEqual(r,saved);
  for(const x of [r,r.aabb,...r.aabb,r.coordinates,r.coordinates.x,r.coordinates.y,r.cell,r.altitude])assert.ok(Object.isFrozen(x));
});
