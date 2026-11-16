import test from 'node:test';
import assert from 'node:assert/strict';
import {createActorCellTriangleResidual as create} from '../engine/world/actor-cell-triangle-residual.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';

function packet(version=4){
  const d=24,c=d+121,p=new Float32Array(version===3?c:c+121);
  p.set([version,1,4,2,0,400,2,100,100]);p.fill(100,16,24);p[15]=d;
  for(const at of version===3?[d]:[d,c]){
    p[at]=1;p[at+2]=at+40;p[at+3]=1;
    p.set([0,0,100000,100000,1,0,0,9,0,1,0,9,0,0,1,1,
      4.25,4.25,100,-100,0,1,0,400,0,0,0,0,1,3855,0,0],at+4);
    p[at+36]=40000;p.fill(2,at+40,at+121);
  }
  if(version===4){p[d+37]=c;p[d+38]=1;p[d+39]=1;}
  return p;
}
const args=()=>({vertices:[[-1,-1,100002],[1,-1,100002],[0,1,100002]],
  cameraPosition:[0,0,100000],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:0});
const inside=(b,x)=>assert.ok(b.min<=x&&x<=b.max,`${x} outside ${JSON.stringify(b)}`);

test('constant plane and exact axial point control use internally extracted heights',()=>{
  for(const version of [3,4]){
    const a=args();a.vertices=Array.from({length:3},()=>[0,0,100002]);
    const r=create(packet(version)).assess(a);assert.equal(r.status,'bounded');
    assert.deepEqual(r.heights,[2,2,2,2]);inside(r.height,2);inside(r.altitude,2);inside(r.residual,0);
    assert.ok(r.residual.max-r.residual.min<1e-8);
    for(const k of ['sourceAuthenticityProven','currentGenerationProven','gpuCertified','runtimeAdmitted',
      'interpolationErrorCertified','rootCertified','clearanceCertified','mathAtan2AgreementProven','wgslAgreementProven'])assert.equal(r[k],false);
  }
});

test('nonplanar actual four heights enclose barycentric scalar samples as sanity only',()=>{
  const p=packet(),o=p[p[15]+2],w=9;
  for(const [x,y,h]of [[4,4,1],[5,4,3],[4,5,5],[5,5,9]])p[o+y*w+x]=h;
  const a=args(),r=create(p).assess(a),surface=createPackedReliefSurface(p);
  assert.equal(r.status,'bounded');assert.deepEqual(r.heights,[1,3,5,9]);
  for(let i=0;i<=12;i++)for(let j=0;j<=12-i;j++){
    const weights=[i/12,j/12,1-(i+j)/12];
    const position=[0,1,2].map(k=>a.vertices.reduce((s,v,n)=>s+weights[n]*v[k],0));
    const sample=surface.samplePosition(position,a);
    assert.equal(sample.actorWeight,1);assert.equal(sample.actorMask,0);
    inside(r.height,sample.height);inside(r.residual,sample.field);
  }
});

test('packet, frame and heights remain private under mutation or foreign injection',()=>{
  const p=packet(),assessor=create(p),r=assessor.assess(args());
  p.fill(NaN);assert.deepEqual(assessor.assess(args()),r);
  for(const extra of [{frame:new Float32Array(32)},{heights:[0,0,0,0]},{actorPlateau:true}])
    assert.equal(assessor.assess({...args(),...extra}).status,'unknown');
  for(const value of [assessor,r,r.heights,r.residual,r.height,r.altitude,r.cell,r.coordinates,r.aabb])assert.ok(Object.isFrozen(value));
});

test('cross-cell, plateau and unsupported radial domains stay unknown',()=>{
  const p=packet();p[p[15]+20]=4;
  assert.match(create(p).assess(args()).reason,/Single source cell/);
  p[p[15]+20]=.5;assert.match(create(p).assess(args()).reason,/plateau/);
  assert.equal(create(packet()).assess({...args(),bodyRadius:100001}).status,'unknown');
  assert.equal(create(packet()).assess({...args(),vertices:[[NaN,0,0],[0,0,0],[1,1,1]]}).status,'unknown');
});

test('schema and resource limits fail before exposing an assessor',()=>{
  for(const p of [new Float32Array(2),new Float32Array(64*1024*1024/4+1),new Float32Array(new SharedArrayBuffer(128))])assert.throws(()=>create(p));
  const p=packet();p[p[p[15]+2]+4*9+4]=401;assert.throws(()=>create(p),/Elevation|elevation/);
  const wrong=packet();wrong[0]=1;assert.throws(()=>create(wrong));
});
