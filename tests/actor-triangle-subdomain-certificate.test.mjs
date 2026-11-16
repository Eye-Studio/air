import test from 'node:test';
import assert from 'node:assert/strict';
import {createActorTriangleSubdomainCertificate as create} from '../engine/world/actor-triangle-subdomain-certificate.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';

function packet(version=4){
  const d=24,c=145,p=new Float32Array(version===3?145:266);
  p.set([version,1,4,2,0,400,2,100,100]);p.fill(100,16,24);p[15]=d;
  for(const at of version===3?[d]:[d,c]){
    p[at]=1;p[at+2]=at+40;p[at+3]=1;
    p.set([0,0,100000,100000,1,0,0,9,0,1,0,9,0,0,1,1,
      4,4.25,100,-100,0,1,0,400,0,0,0,0,1,3855,0,0],at+4);p[at+36]=40000;
    for(let y=0;y<9;y++)for(let x=0;x<9;x++)p[at+40+y*9+x]=20+10*Math.abs(x-4);
  }
  if(version===4){p[d+37]=c;p[d+38]=1;p[d+39]=1;}return p;
}
const args=()=>({vertices:[[-100,-10,100020],[100,-10,100020],[0,10,100020]],
  cameraPosition:[0,0,100000],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:0});
const area=v=>Math.abs((v[1][0]-v[0][0])*(v[2][1]-v[0][1])-(v[1][1]-v[0][1])*(v[2][0]-v[0][0]))/2;
const inside=(r,x)=>assert.ok(r.min<=x&&x<=r.max,`${x} outside ${JSON.stringify(r)}`);

test('exact closed four-child cover preserves area, endpoints, and scalar sanity',()=>{
  for(const version of [3,4]){
    const p=packet(version),a=args(),r=create(p).assess(a),surface=createPackedReliefSurface(p);
    assert.equal(r.status,'bounded');assert.equal(r.coverageProven,true);
    assert.deepEqual(r.midpointChecks,{checked:9,exact:9});assert.deepEqual(r.evaluations,{piecewise:4,taylor:0,total:4});
    assert.equal(r.children.reduce((s,c)=>s+area(c.vertices),0),area(a.vertices));
    assert.ok(r.children.every(c=>area(c.vertices)===area(a.vertices)/4));
    assert.deepEqual(r.children.map(c=>c.vertices),[
      [a.vertices[0],r.midpoints[0],r.midpoints[2]],
      [r.midpoints[0],a.vertices[1],r.midpoints[1]],
      [r.midpoints[2],r.midpoints[1],a.vertices[2]],r.midpoints]);
    for(let i=0;i<=12;i++)for(let j=0;j<=12-i;j++){
      const u=i/12,v=j/12,pos=[0,1,2].map(k=>a.vertices[0][k]+u*(a.vertices[1][k]-a.vertices[0][k])+v*(a.vertices[2][k]-a.vertices[0][k]));
      inside(r.residual,surface.samplePosition(pos,a).field);
    }
    assert.equal(r.scalarSourceQueries,0);
  }
});

test('nonrepresentable exact midpoint rejects before any child assessment',()=>{
  const a=args();a.vertices[0][0]=1;a.vertices[1][0]=1+Number.EPSILON;
  const r=create(packet()).assess(a);assert.equal(r.status,'unknown');assert.match(r.reason,/midpoint/);
  assert.equal(r.midpointChecks.checked,9);assert.ok(r.midpointChecks.exact<9);
  assert.equal(r.evaluations.total,0);assert.equal(r.coverageProven,false);assert.ok(!r.children);
});

test('signed zeros and representable subnormal means are handled exactly',()=>{
  const a=args(),m=Number.MIN_VALUE;a.vertices=[[m,-0,100020],[3*m,0,100020],[5*m,-0,100020]];
  const r=create(packet()).assess(a);assert.deepEqual(r.midpointChecks,{checked:9,exact:9});
  assert.equal(r.midpoints[0][0],2*m);assert.equal(r.midpoints[1][0],4*m);assert.equal(r.midpoints[2][0],3*m);
  assert.equal(r.evaluations.total,4);
  const bad=args();bad.vertices[0][0]=0;bad.vertices[1][0]=m;
  assert.equal(create(packet()).assess(bad).evaluations.total,0);
});

test('overflowing sums are checked exactly, nonfinite inputs cannot launch children',()=>{
  const a=args();a.vertices=a.vertices.map(v=>[Number.MAX_VALUE,v[1],v[2]]);
  const r=create(packet()).assess(a);assert.deepEqual(r.midpointChecks,{checked:9,exact:9});
  assert.equal(r.midpoints[0][0],Number.MAX_VALUE);assert.equal(r.status,'unknown');assert.equal(r.evaluations.total,4);
  assert.ok(r.children.every(c=>c.result.status==='unknown'));
  a.vertices[0][0]=Infinity;assert.equal(create(packet()).assess(a).evaluations.total,0);
});

test('one unknown child prevents parent certification without dropping its work',()=>{
  const a=args();a.vertices=[[-3500,0,100020],[0,0,100020],[0,100,100020]];
  const r=create(packet()).assess(a);assert.equal(r.status,'unknown');assert.equal(r.coverageProven,true);
  assert.equal(r.children.filter(c=>c.result.status==='unknown').length,1);
  assert.equal(r.evaluations.total,4);assert.ok(!r.residual);
});

test('source ownership, frozen metadata, fixed caps and false qualification',()=>{
  const p=packet(),owner=create(p),a=args(),r=owner.assess(a),copy=structuredClone(r);
  p.fill(NaN);a.vertices[0].fill(NaN);assert.deepEqual(r,copy);assert.deepEqual(owner.assess(args()),r);
  for(const value of [r,r.children,...r.children,r.midpoints,...r.midpoints,r.evaluations,
    ...r.children.map(c=>c.vertices),...r.children.flatMap(c=>c.vertices)])assert.ok(Object.isFrozen(value));
  for(const k of ['sourceAuthenticityProven','currentGenerationProven','mathAtan2AgreementProven','wgslAgreementProven',
    'rootCertified','runtimeAdmitted','gpuCertified','interpolationErrorCertified','clearanceCertified'])assert.equal(r[k],false);
  assert.throws(()=>create(packet(),{depth:2}),/fixed/);
  assert.equal(owner.assess({...args(),maxCells:100}).evaluations.total,0);
});
