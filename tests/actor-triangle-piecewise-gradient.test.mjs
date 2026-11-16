import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createActorTrianglePiecewiseGradient as create} from '../engine/world/actor-triangle-piecewise-gradient.mjs';
import {createActorCellTriangleTaylor} from '../engine/world/actor-cell-triangle-taylor.mjs';
import {boundTriangleReferenceCoordinates as coordinates} from '../engine/world/triangle-reference-coordinate-envelope.mjs';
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
const inside=(b,x,t=0)=>assert.ok(b.min-t<=x&&x<=b.max+t,`${x} outside ${JSON.stringify(b)}`);
const position=(a,u,v)=>[0,1,2].map(k=>a.vertices[0][k]+u*(a.vertices[1][k]-a.vertices[0][k])+v*(a.vertices[2][k]-a.vertices[0][k]));

test('analytic C0 slope jump includes both one-sided gradients and field ranges',()=>{
  for(const version of [3,4]){
    const p=packet(version),a=args(),r=create(p).assess(a),surface=createPackedReliefSurface(p);
    assert.equal(r.status,'bounded');assert.equal(r.cellCount,2);
    assert.deepEqual(r.cells.map(c=>[c.x,c.y]),[[3,4],[4,4]]);
    const field=(u,v)=>surface.samplePosition(position(a,u,v),a).field;
    for(const u of [.25,.75]){
      const pos=position(a,u,0),x=pos[0],n=Math.hypot(...pos);
      // Source x = 4 + 100*atan(x/z); the source slope is +/-10.
      const expected=200*x/n-Math.sign(x)*10*100*pos[2]/(pos[2]**2+x*x)*200;
      inside(r.gradient.u,expected);
      inside(r.gradient.u,(field(u+1e-4,0)-field(u-1e-4,0))/2e-4,1e-6);
    }
    const vf=[field(0,0),field(1,0),field(0,1)];
    for(let i=0;i<=16;i++)for(let j=0;j<=16-i;j++){
      const u=i/16,v=j/16,value=field(u,v),linear=(1-u-v)*vf[0]+u*vf[1]+v*vf[2];
      inside(r.meanValueResidual,value);inside(r.interpolationResidual,value);inside(r.residual,value);
      assert.ok(Math.abs(value-linear)<=r.interpolationDeviationUpper+1e-9);
    }
    assert.ok(r.residual.min>=r.meanValueResidual.min&&r.residual.max<=r.meanValueResidual.max);
    assert.equal(r.scalarSourceQueries,0);
  }
});

test('a triangle on a grid line retains boundary-adjacent one-sided cells',()=>{
  const a=args();a.vertices=[[0,-10,100020],[0,0,100020],[0,10,100020]];
  const r=create(packet()).assess(a);assert.equal(r.status,'bounded');
  assert.deepEqual([...new Set(r.cells.map(c=>c.x))],[3,4]);
  assert.ok(r.cellCount<=16);
});

test('cell count is bounded before enumeration, never silently truncated',()=>{
  for(const maxCells of [0,17,1.5,NaN,Infinity])assert.throws(()=>create(new Float32Array(0),{maxCells}),/budget/);
  assert.match(create(packet(),{maxCells:1}).assess(args()).reason,/budget/);
  const a=args();a.vertices=[[-2500,-2500,100020],[2500,-2500,100020],[0,2500,100020]];
  assert.match(create(packet()).assess(a).reason,/budget/);
  const source=readFileSync(new URL('../engine/world/actor-triangle-piecewise-gradient.mjs',import.meta.url),'utf8');
  assert.ok(source.indexOf('count>maxCells')<source.indexOf('for(let y=r.y0'));
});

test('strict coordinate default is unchanged; relaxed mode is explicit and plateau stays mandatory',()=>{
  const p=packet(),a=args(),frame=p.slice(28,60);
  assert.match(coordinates({...a,frame}).reason,/Single source cell/);
  const r=coordinates({...a,frame},{singleCell:false});assert.equal(r.status,'bounded');assert.ok(Object.isFrozen(r.cellRange));
  assert.equal(coordinates({...a,frame},{singleCell:'false'}).status,'unknown');
  p[44]=.5;assert.match(create(p).assess(a).reason,/plateau/);
  assert.equal(create(packet()).assess({...a,bodyRadius:NaN}).status,'unknown');
});

test('source ownership, false qualification flags, and deeply frozen results',()=>{
  const p=packet(),owner=create(p),a=args(),r=owner.assess(a),copy=structuredClone(r);
  p.fill(NaN);a.vertices[0].fill(NaN);assert.deepEqual(r,copy);assert.deepEqual(owner.assess(args()),r);
  for(const k of ['sourceAuthenticityProven','currentGenerationProven','mathAtan2AgreementProven',
    'wgslAgreementProven','gpuCertified','runtimeAdmitted','rootCertified','clearanceCertified','interpolationErrorCertified'])assert.equal(r[k],false);
  for(const value of [r,r.cells,...r.cells,r.gradient,r.gradient.u,r.gradient.v,r.vertexFields,...r.vertexFields,r.residual])assert.ok(Object.isFrozen(value));
  assert.equal(owner.assess({...args(),heights:[0,0,0,0]}).status,'unknown');
  for(const name of ['actor-triangle-reference-kernel.mjs','actor-triangle-piecewise-gradient.mjs']){
    const source=readFileSync(new URL('../engine/world/'+name,import.meta.url),'utf8');
    assert.ok(!/samplePosition|buildHeightEnvelope|\.query\(/.test(source));
  }
});

test('Taylor serialized synthetic outputs remain byte/numerically identical through kernel extraction',()=>{
  const source=readFileSync(new URL('./actor-cell-triangle-taylor.test.mjs',import.meta.url),'utf8');
  const fixture=new Function(source.slice(source.indexOf('function packet('),source.indexOf('const inside='))+';return {packet,args};')();
  const output=[{},{slope:3,elevation:20},{slope:2,cross:1,elevation:30}]
    .map(o=>createActorCellTriangleTaylor(fixture.packet(o)).assess(fixture.args()));
  assert.equal(createHash('sha256').update(JSON.stringify(output)).digest('hex'),
    '24531a366fcf3a38574763372f18a8651267ce551384511c8a2dfc1f2f770a1f');
});
