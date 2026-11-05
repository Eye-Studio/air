import test from 'node:test';
import assert from 'node:assert/strict';
import { interpolateRasterTriangle,projectCharacterVertices } from '../tools/character-raster-conditioning.mjs';
const vertex=(x,y,w=1)=>({x,y,w,world:[x*w,y*w,-w],normal:[0,0,1]});
test('raster conditioning preserves perspective field interpolation and winding',()=>{
  const v=[vertex(0,0),vertex(2,0,2),vertex(0,2,4)];
  const a=interpolateRasterTriangle(v,.5,.5),b=interpolateRasterTriangle([...v].reverse(),.5,.5);
  assert.equal(a.inside,true);assert.ok(Math.abs(a.distance-b.distance)<1e-12);
  assert.deepEqual(a.normal,[0,0,1]);assert.ok(a.minimumAltitudePixels>1);
  assert.equal(interpolateRasterTriangle(v,1.5,1).inside,false);
});
test('subpixel snapping can amplify tiny vertex perturbation on a thin triangle',()=>{
  const a=[vertex(0,0),vertex(1.00194,0),vertex(0,.00196)];
  a[1].normal=[1,0,0];a[2].normal=[0,1,0];
  const b=a.map(p=>({...p}));b[1].x+=.00002;
  const continuousA=interpolateRasterTriangle(a,.4,.0005),continuousB=interpolateRasterTriangle(b,.4,.0005);
  const snappedA=interpolateRasterTriangle(a,.4,.0005,8),snappedB=interpolateRasterTriangle(b,.4,.0005,8);
  const difference=(a,b)=>Math.hypot(...a.normal.map((n,k)=>n-b.normal[k]));
  assert.ok(difference(snappedA,snappedB)>difference(continuousA,continuousB)*50);
  assert.ok(continuousA.minimumAltitudePixels<.002);
});
test('degenerate, nonfinite, invalid quantization and behind-eye inputs reject safely',()=>{
  assert.equal(interpolateRasterTriangle([vertex(0,0),vertex(1,0),vertex(2,0)],.5,0),null);
  assert.throws(()=>interpolateRasterTriangle([vertex(0,0),vertex(1,0),vertex(0,1)],0,0,17));
  assert.throws(()=>interpolateRasterTriangle([vertex(0,0),vertex(1,0),vertex(0,1,-1)],0,0));
  assert.throws(()=>interpolateRasterTriangle([vertex(NaN,0),vertex(1,0),vertex(0,1)],0,0));
});
test('authored projection uses independent side-by-side eye placement and camera height',()=>{
  const model=[1,0,0,0,0,1,0,0,0,0,1,0,0,.9,-4,1];
  const project=eye=>projectCharacterVertices([0,0,0],[0,0,1],model,{width:128,height:128,eyeCount:2,eye})[0];
  assert.ok(project(0).x>32);assert.ok(project(1).x<96);
  assert.ok(Math.abs(project(0).y-64)<1e-5);
});
