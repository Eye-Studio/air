import test from 'node:test';
import assert from 'node:assert/strict';
import {createFilmRayReference} from '../engine/water/liquid-film-ray-reference.mjs';
import {filmPatchFixture} from './liquid-film-ray-fixtures.mjs';
test('vertical rays enter the graph, exit from inside and meet bottom with signed normal',()=>{
  const oracle=createFilmRayReference(filmPatchFixture());
  const enter=oracle.intersect([.005,.03,.005],[0,-1,0]);assert.ok(Math.abs(enter.t-.02)<1e-8);
  assert.deepEqual(enter.normal,[-0,1,-0]);assert.equal(enter.entering,1);
  const exit=oracle.intersect([.005,.005,.005],[0,1,0]);assert.equal(exit.entering,0);
  const bottom=oracle.intersect([.005,.005,.005],[0,-1,0]);assert.equal(bottom.t,.005);assert.deepEqual(bottom.normal,[0,-1,0]);
  assert.equal(oracle.contains([.005,.005,.005]),1);assert.equal(oracle.contains([.005,.03,.005]),0);
});
test('geometry normals derive from bilinear H rather than packed analytic slopes',()=>{
  const oracle=createFilmRayReference(filmPatchFixture([.01,.02,.03,.01,.02,.03,.01,.02,.03]));
  const sample=oracle.sample([.005,0,.005]);assert.ok(Math.abs(sample.dx-1)<1e-6);assert.equal(sample.dz,0);
  const hit=oracle.intersect([.005,.04,.005],[0,-1,0]);assert.ok(Math.abs(hit.normal[0]+Math.SQRT1_2)<1e-6);
  assert.ok(Math.abs(hit.t-.025)<1e-8);
});
test('negative coordinates, dry cells and known-origin thin-film continuation',()=>{
  const h=Math.fround(1e-6),oracle=createFilmRayReference(filmPatchFixture(Array(9).fill(h),[-1,-1]));
  const hit=oracle.intersect([-.005,h,-.005],[0,-1,0],{knownOrigin:true});
  assert.ok(Math.abs(hit.t-h)<1e-12);assert.deepEqual(hit.normal,[0,-1,0]);
  const dry=createFilmRayReference(filmPatchFixture(Array(9).fill(0)));
  assert.equal(dry.intersect([.005,.03,.005],[0,-1,0]).t,-1);
  assert.throws(()=>oracle.intersect([0,0,0],[0,0,0]),/ray/);
});

test('oblique quadratic intersection lies on the same bilinear graph and geometric normal',()=>{
  const oracle=createFilmRayReference(filmPatchFixture([.01,.01,.01,.01,.02,.03,.01,.03,.05]));
  const ro=[.002,.018,.003],rd=[1,-1,1].map(v=>v/Math.sqrt(3));
  const hit=oracle.intersect(ro,rd);assert.ok(hit.t>0);assert.equal(hit.entering,1);
  const point=ro.map((v,i)=>v+hit.t*rd[i]),sample=oracle.sample(point);
  assert.ok(Math.abs(point[1]-sample.height)<1e-12);
  const norm=Math.hypot(sample.dx,1,sample.dz);
  assert.ok(Math.abs(hit.normal[0]+sample.dx/norm)<1e-12);
  assert.equal(oracle.intersect(ro,rd,{tMax:hit.t*.5}).t,-1);
});

test('wet outer boundaries close the volume, and known origin does not discard positive tMin',()=>{
  const oracle=createFilmRayReference(filmPatchFixture());
  const entry=oracle.intersect([-.005,.005,.005],[1,0,0]);assert.equal(entry.t,.005);assert.deepEqual(entry.normal,[-1,0,0]);
  const exit=oracle.intersect([.005,.005,.005],[-1,0,0]);assert.equal(exit.entering,0);assert.deepEqual(exit.normal,[-1,0,0]);
  const clipped=oracle.intersect([.005,.005,.005],[0,-1,0],{tMin:.005,knownOrigin:true});assert.equal(clipped.t,.005);
});

test('wet tangency and corner-only contact do not change medium; lateral wall is boundary',()=>{
  const wet=createFilmRayReference(filmPatchFixture(Array(9).fill(1),[0,0],1));
  assert.equal(wet.intersect([-1,.5,1],[1,0,-1],{tMax:2}).t,-1);
  assert.equal(wet.contains([0,.5,1]),2);
  const saddle=createFilmRayReference(filmPatchFixture([1.25,.75,.25,.75,1.25,1.75,.25,1.75,3.25],[0,0],1));
  assert.equal(saddle.intersect([0,1,0],[1,0,1],{tMin:.125,tMax:.875}).t,-1);
});

test('stationary seam axes select half-open cell for both sample and hit normal',()=>{
  const oracle=createFilmRayReference(filmPatchFixture([.01,.02,.04,.01,.02,.04,.01,.02,.04]));
  const x=Math.fround(.01),point=[x,.03,.005],sample=oracle.sample(point);
  assert.ok(Math.abs(sample.dx-2)<1e-6);
  const hit=oracle.intersect(point,[0,-1,0]);
  assert.ok(Math.abs(hit.normal[0]+sample.dx/Math.hypot(sample.dx,1))<1e-12);
});
