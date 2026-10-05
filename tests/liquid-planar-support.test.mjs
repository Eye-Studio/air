import test from 'node:test';
import assert from 'node:assert/strict';
import {planLiquidSupportTiles} from '../engine/water/liquid-sparse-support.mjs';
import {createGlassLiquidScene} from '../engine/game/glass-liquid-scene.mjs';
const f32=Math.fround;
const points=(...records)=>Float32Array.from(records.flatMap(p=>[p[0],p[1],p[2]??1e-6,0]));
const plan=(positions,options={})=>planLiquidSupportTiles({positions,count:positions.length/4,
  pitch:.002,supportRadius:.016,tileCells:8,maxTiles:2048,maxReferences:32768,planarFilm:true,...options});

test('film planner uses one floor plane and two-dimensional node count',()=>{
  const p=points([0,0],[.2,-.1]),film=plan(p);
  assert.equal(film.nodesPerTile,81);assert.equal(film.planarFilm,true);
  for(let i=0;i<film.tileCount;i++)assert.equal(film.tileCoords[i*3+1],0);
  const spatial=Float32Array.from([0,0,0,1,.2,0,-.1,1]);
  const bulk=plan(spatial,{planarFilm:false});
  assert.equal(bulk.nodesPerTile,729);
  assert.ok(bulk.tileCount>=film.tileCount*2);
  assert.ok(bulk.tileCount*bulk.nodesPerTile>=film.tileCount*film.nodesPerTile*18);
});

test('every supported lattice node has all boundary-owning film tiles and contributors',()=>{
  const p=points([0,0],[.016,-.016],[-.038,.011]);
  const result=plan(p),lookup=new Map();
  for(let i=0;i<result.tileCount;i++){
    lookup.set(`${result.tileCoords[3*i]},${result.tileCoords[3*i+2]}`,
      new Set(result.indices.slice(result.offsets[i],result.offsets[i+1])));
  }
  const owners=i=>Array.from({length:Math.floor(i/8)-Math.floor((i-1)/8)+1},(_,n)=>Math.floor((i-1)/8)+n);
  for(let particle=0;particle<p.length/4;particle++){
    for(let x=-40;x<=40;x++)for(let z=-40;z<=40;z++){
      const dx=f32(result.pitch*x)-p[4*particle],dz=f32(result.pitch*z)-p[4*particle+1];
      if(Math.abs(dx)>result.supportRadius||Math.abs(dz)>result.supportRadius)continue;
      for(const tx of owners(x))for(const tz of owners(z)){
        assert.ok(lookup.get(`${tx},${tz}`)?.has(particle),`missing node${x},${z}, particle${particle}, tile${tx},${tz}`);
      }
    }
  }
});

test('assigned volume changes do not change film footprint or use volume as altitude',()=>{
  const a=plan(points([.1,-.02,1e-6])),b=plan(points([.1,-.02,1e20]));
  assert.deepEqual(a.tileCoords,b.tileCoords);assert.deepEqual(a.indices,b.indices);
});

test('empty film and poisoned inactive records retain exact active-count semantics',()=>{
  const p=new Float32Array(32).fill(NaN);p.set([0,0,1e-6,0]);
  const active=plan(p,{count:1});assert.ok(active.tileCount>0);
  const empty=plan(p,{count:0});assert.equal(empty.tileCount,0);assert.equal(empty.referenceCount,0);
});

test('invalid deposits and unresolved local coordinates reject without truncation',()=>{
  for(const p of [Float32Array.of(0,0,0,0),Float32Array.of(0,0,1e-6,1),
    Float32Array.of(NaN,0,1e-6,0),Float32Array.of(4096,0,1e-6,0)])assert.throws(()=>plan(p));
  assert.throws(()=>plan(points([0,0]),{planarFilm:1}),RangeError);
  assert.throws(()=>plan(points([0,0]),{maxTiles:1}),/capacity/);
  assert.throws(()=>plan(points([0,0]),{maxReferences:1}),/capacity/);
});

test('483 authored film deposits retain each identity with bounded occupied floor tiles',()=>{
  const scene=createGlassLiquidScene(),p=new Float32Array(scene.count*4);
  for(let i=0;i<scene.count;i++){
    p.set([f32((i%23)*.002),f32(Math.floor(i/23)*.002),scene.surface.particleVolume,0],i*4);
  }
  const result=plan(p);
  assert.ok(result.tileCount<100);
  assert.ok(result.referenceCount<8192);
  assert.equal(new Set(result.indices).size,scene.count);
});
