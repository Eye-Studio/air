import test from 'node:test';
import assert from 'node:assert/strict';
import {createActorCellTriangleTaylor as create} from '../engine/world/actor-cell-triangle-taylor.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';

function packet({slope=0,cross=0,elevation=2}={}){
  const d=24,c=145,p=new Float32Array(266);
  p.set([4,1,4,2,0,400,2,100,100]);p.fill(100,16,24);p[15]=d;
  for(const at of [d,c]){
    p[at]=1;p[at+2]=at+40;p[at+3]=1;
    p.set([0,0,100000,100000,1,0,0,9,0,1,0,9,0,0,1,1,
      4.25,4.25,100,-100,0,1,0,400,0,0,0,0,1,3855,0,0],at+4);p[at+36]=40000;
    for(let y=0;y<9;y++)for(let x=0;x<9;x++)p[at+40+y*9+x]=elevation+slope*x+cross*x*y;
  }
  p[d+37]=c;p[d+38]=1;p[d+39]=1;return p;
}
const args=()=>({vertices:[[-10,-10,100002],[10,-10,100002],[0,10,100002]],
  cameraPosition:[0,0,100000],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:0});
const inside=(b,x,tolerance=0)=>assert.ok(b.min-tolerance<=x&&x<=b.max+tolerance,
  `${x} outside ${JSON.stringify(b)}`);
const scalar=(surface,a,u,v)=>surface.samplePosition([0,1,2].map(k=>a.vertices[0][k]
  +u*(a.vertices[1][k]-a.vertices[0][k])+v*(a.vertices[2][k]-a.vertices[0][k])),a).field;

test('constant nonzero elevation and degenerate axial plane retain cancellation',()=>{
  const a=args();a.vertices=Array.from({length:3},()=>[0,0,100002]);
  const r=create(packet()).assess(a);assert.equal(r.status,'bounded');inside(r.residual,0);
  assert.ok(r.interpolationDeviationUpper<1e-15);assert.ok(r.residual.max-r.residual.min<1e-8);
  for(const key of ['runtimeAdmitted','gpuCertified','sourceAuthenticityProven','currentGenerationProven',
    'rootCertified','clearanceCertified','mathAtan2AgreementProven','wgslAgreementProven','interpolationErrorCertified'])assert.equal(r[key],false);
});

test('analytic spherical curvature is enclosed in barycentric Hessian',()=>{
  const r=create(packet()).assess(args());assert.equal(r.status,'bounded');
  // At u=v=1/3: x=0,y=-10/3; radial graph is sqrt(x*x+y*y+z*z)-R.
  const z=100002,y=-10/3,n=Math.hypot(y,z);
  inside(r.derivatives.hessian.uu,400/n);
  inside(r.derivatives.hessian.uv,200/n);
  inside(r.derivatives.hessian.vv,100/n+400*z*z/n**3);
  assert.ok(r.interpolationDeviationUpper<.01);
});

test('slope and mixed-cell curvature agree with finite differences as sanity only',()=>{
  for(const options of [{slope:3,elevation:20},{slope:2,cross:1,elevation:30}]){
    const p=packet(options),a=args(),surface=createPackedReliefSurface(p),r=create(p).assess(a);
    assert.equal(r.status,'bounded');const u=.3,v=.3,step=.01;
    const value=(u,v)=>scalar(surface,a,u,v),center=value(u,v);
    const du=(value(u+step,v)-value(u-step,v))/(2*step);
    const dv=(value(u,v+step)-value(u,v-step))/(2*step);
    inside(r.derivatives.gradient[0],du,1e-7);inside(r.derivatives.gradient[1],dv,1e-7);
    inside(r.derivatives.hessian.uu,(value(u+step,v)-2*center+value(u-step,v))/step**2,1e-6);
    inside(r.derivatives.hessian.vv,(value(u,v+step)-2*center+value(u,v-step))/step**2,1e-6);
    inside(r.derivatives.hessian.uv,(value(u+step,v+step)-value(u+step,v-step)
      -value(u-step,v+step)+value(u-step,v-step))/(4*step**2),1e-6);
    for(let i=0;i<=10;i++)for(let j=0;j<=10-i;j++)inside(r.residual,value(i/10,j/10));
    assert.ok(r.interpolationDeviationUpper<.02,'Slope/elevation must not become a broad independent range');
    r.vertexFields.forEach((b,k)=>inside(b,value(k===1?1:0,k===2?1:0)));
  }
});

test('single-cell, plateau and unsupported domains are never inferred from samples',()=>{
  const p=packet();p[p[15]+20]=4;assert.match(create(p).assess(args()).reason,/Single source cell/);
  p[p[15]+20]=.5;assert.match(create(p).assess(args()).reason,/plateau/);
  assert.equal(create(packet()).assess({...args(),bodyRadius:NaN}).status,'unknown');
  assert.equal(create(packet()).assess({...args(),frame:new Float32Array(32)}).status,'unknown');
  assert.equal(create(packet()).assess({...args(),cameraPosition:[0,0,0]}).status,'unknown');
  assert.throws(()=>create(new Float32Array(4)));
});

test('owned source and deeply frozen results survive external mutation',()=>{
  const p=packet({slope:2}),assessor=create(p),a=args(),r=assessor.assess(a),copy=structuredClone(r);
  p.fill(NaN);a.vertices[0].fill(NaN);assert.deepEqual(r,copy);assert.deepEqual(assessor.assess(args()),r);
  for(const v of [r,r.derivatives,r.derivatives.value,r.derivatives.gradient,...r.derivatives.gradient,
    r.derivatives.hessian,...Object.values(r.derivatives.hessian),r.vertexFields,...r.vertexFields,r.residual])assert.ok(Object.isFrozen(v));
});
