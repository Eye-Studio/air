import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { buildGeographicCasterMesh as build } from '../engine/world/geographic-caster-mesh.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { packRigidVertices } from '../rhi/rigid-surface-pass.mjs';
const scope={window:{}};
vm.runInNewContext(readFileSync(new URL('../engine/world.js',import.meta.url),'utf8'),scope);
const world=scope.window.EngineWorld;
const args=()=>({world,sampleHeight:(lat,lon)=>100+lat+lon/20,radius:6371000,lat:46.58,lon:10.4,
  latitudeSpan:.5,longitudeSpan:.8,longitudeSegments:8,latitudeSegments:6});

test('flat-height regional mesh retains spherical sag and fits existing shadow upload',()=>{
  const r=build({...args(),sampleHeight:()=>0});
  const center=(3*9+4)*3;
  assert.ok(Math.abs(r.mesh.positions[center+1])<1e-6);
  assert.ok(r.mesh.positions[1]<-50,'distant edge curves below tangent, not a hovering plane');
  const frame=createStaticSunShadowFrame({bounds:r.bounds,axes:r.frame.axes,worldSun:r.frame.axes[1]});
  assert.equal(frame.enabled,true);
  const packed=packRigidVertices(r.mesh);
  assert.equal(packed.indices.length,r.metadata.triangleCount*3);
  assert.equal(packed.vertices.byteLength,r.metadata.vertexCount*32);
  for(let i=0;i<r.mesh.positions.length;i+=3){
    const p=r.mesh.positions.subarray(i,i+3),m=frame.matrix;
    for(let row=0;row<3;row++){
      const value=m[row]*p[0]+m[4+row]*p[1]+m[8+row]*p[2]+m[12+row];
      assert.ok(value>=(row===2?0:-1)&&value<=1);
    }
  }
});
test('tens-of-km geometry is real spherical mapping with one F32 local cast and outward winding',()=>{
  const options=args(),r=build(options),{mesh,frame,metadata}=r;
  assert.ok(mesh.positions instanceof Float32Array&&mesh.normals instanceof Float32Array&&mesh.uvs instanceof Float32Array&&mesh.indices instanceof Uint32Array);
  assert.equal(metadata.vertexCount,63);assert.equal(metadata.triangleCount,96);assert.equal(metadata.sampleCount,64);
  assert.ok(r.bounds.max[0]-r.bounds.min[0]>50000);assert.ok(r.bounds.max[2]-r.bounds.min[2]>50000);
  const phi=46.58+.25,lambda=10.4-.4;
  const p=world.latLonToWorld({lat:phi,lon:lambda,height:options.sampleHeight(phi,lambda)},
    {center:{x:0,y:0,z:0},radius:6371000,geodeticModel:'sphere'});
  const delta=[p.x,p.y,p.z].map((v,k)=>v-frame.anchor[k]);
  for(let k=0;k<3;k++)assert.equal(mesh.positions[k],Math.fround(delta.reduce((s,v,j)=>s+v*frame.axes[k][j],0)));
  for(let t=0;t<mesh.indices.length;t+=3){
    const [a,b,c]=Array.from(mesh.indices.slice(t,t+3),i=>Array.from(mesh.positions.slice(i*3,i*3+3)));
    const u=b.map((v,k)=>v-a[k]),v=c.map((x,k)=>x-a[k]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    assert.ok(n[1]>0);
  }
  assert.equal(metadata.sourceCoverageCertified,false);assert.equal(metadata.canonicalV4Certified,false);
  assert.ok(Object.isFrozen(frame.anchor)&&frame.axes.every(Object.isFrozen));
});
test('dateline is wrapped for sampling but UV chart and local geometry remain continuous',()=>{
  const seen=[],r=build({...args(),lat:0,lon:179.9,sampleHeight:(lat,lon)=>{seen.push(lon);return -100;}});
  assert.ok(seen.some(lon=>lon< -179)&&seen.some(lon=>lon>179));
  assert.ok(seen.every(lon=>lon>=-180&&lon<180));assert.equal(r.metadata.crossesDateline,true);
  assert.ok(r.mesh.uvs.some((v,i)=>i%2===0&&v>1));
  const again=build({...args(),lat:0,lon:179.9,sampleHeight:()=>-100});
  r.mesh.positions.fill(0);assert.ok(again.mesh.positions.some(v=>v!==0));
});
test('domains and budgets reject before sampler/allocation; invalid heights/maps fail closed',()=>{
  for(const change of [{latitudeSegments:0},{longitudeSegments:1.5},{longitudeSegments:512,latitudeSegments:512},
    {latitudeSpan:0},{longitudeSpan:180},{lat:89.9},{radius:0},{lon:NaN}]){
    let count=0;assert.throws(()=>build({...args(),...change,sampleHeight(){count++;return 0;}}));assert.equal(count,0);
  }
  for(const height of [NaN,Infinity,-6371000,Promise.resolve(0)])assert.throws(()=>build({...args(),sampleHeight:()=>height}),/height/);
  assert.throws(()=>build({...args(),world:{...world,latLonToWorld:()=>({x:NaN,y:0,z:0})}}),/mapped vertex/);
});
test('real owned decoded base DEM feeds geographic caster samples without a replacement sampler',()=>{
  const bytes=readFileSync(new URL('../assets/world/terrain/global/relief-10min.airdem',import.meta.url));
  const relief=decodeGlobalRelief(bytes),r=build({...args(),sampleHeight:relief.sampleHeight});
  assert.equal(r.metadata.anchorHeight,relief.sampleHeight(46.58,10.4));
  assert.ok(r.mesh.positions.every(Number.isFinite));assert.ok(r.mesh.normals.every(Number.isFinite));
  assert.ok(r.metadata.sampledMaximumHeight>r.metadata.sampledMinimumHeight);
  assert.ok(r.metadata.maxObservedComponentRoundingMeters<.01);
});
