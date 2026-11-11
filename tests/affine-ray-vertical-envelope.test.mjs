import test from 'node:test';
import assert from 'node:assert/strict';
import {boundAffineRayVertical as bound} from '../engine/world/affine-ray-vertical-envelope.mjs';
import * as f from '../engine/world/f32-coordinate-interval.mjs';

test('shared time preserves oblique tangent cancellation without erasing rounding reserve',()=>{
  const q=Math.fround(Math.SQRT1_2),args={origin:[0,0,0],cameraPosition:[0,0,0],direction:[q,-q,0],
    up:[f.interval(q,q),f.interval(q,q),f.interval(0,0)],t0:0,t1:1000};
  const b=bound(args),t=f.interval(0,1000),d=args.direction.map(v=>f.mul(f.interval(v,v),t));
  const old=f.dot3(d,args.up);
  assert.ok(b.vertical.min<0&&b.vertical.max>0&&b.reserve>0);
  assert.ok(b.vertical.max-b.vertical.min<(old.max-old.min)/1000);
  assert.equal(b.gpuCertified,false);assert.ok(Object.isFrozen(b.vertical));
});

test('deterministic F32 construction and dot permutations remain enclosed in the declared model',()=>{
  let seed=71229;const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]],F=Math.fround;
  for(let sample=0;sample<400;sample++){
    const origin=Array.from({length:3},()=>F((random()-.5)*1000));
    const cameraPosition=Array.from({length:3},()=>F((random()-.5)*1000));
    const direction=Array.from({length:3},()=>F(random()*2-1));
    const u=Array.from({length:3},()=>F(random()*2-1)),up=u.map(v=>f.interval(v-2e-7,v+2e-7));
    const t0=random()*1e4,t1=t0+random()*1e5,args={origin,cameraPosition,direction,up,t0,t1},b=bound(args).vertical;
    for(const fraction of [0,.13,.5,.81,1])for(const fused of [false,true]){
      const t=F(t0+(t1-t0)*fraction),d=origin.map((v,i)=>F(F(v+(fused?direction[i]*t:F(direction[i]*t)))-cameraPosition[i]));
      const products=d.map((v,i)=>F(v*u[i]));
      for(const [i,j,k]of permutations){
        const value=F(F(products[i]+products[j])+products[k]);assert.ok(value>=b.min&&value<=b.max);
      }
    }
  }
});

test('unsupported data cannot silently become a vertical bound',()=>{
  const args={origin:[0,0,0],cameraPosition:[0,0,0],direction:[0,0,1],up:[f.interval(0,0),f.interval(0,0),f.interval(1,1)],t0:0,t1:100};
  for(const change of [{direction:[0,0,3]},{origin:[Infinity,0,0]},{t0:-1},{t1:1e8},{up:[{min:1,max:-1},...args.up.slice(1)]}])
    assert.throws(()=>bound({...args,...change}),RangeError);
  for(const name of ['origin','cameraPosition','direction','up'])
    assert.throws(()=>bound({...args,[name]:new Array(3)}),RangeError);
});

test('uncertain-up cross term, input FTZ amplification and rounded time endpoints remain enclosed',()=>{
  const base={origin:[1e8,0,0],cameraPosition:[1e8,0,0],direction:[1,0,0],
    up:[f.interval(-1,1),f.interval(0,0),f.interval(0,0)],t0:5,t1:5};
  const b=bound(base).vertical;assert.ok(b.min<=-8&&b.max>=8);
  const tiny=bound({...base,origin:[0,0,0],cameraPosition:[0,0,0],direction:[2**-127,0,0],t0:1e7,t1:1e7});
  assert.ok(tiny.vertical.min<=0&&tiny.vertical.max>=0);
  const flushedUp=bound({...base,up:[f.interval(2**-127,2**-127),f.interval(0,0),f.interval(0,0)]});
  assert.ok(flushedUp.vertical.min<=0&&flushedUp.vertical.max>=0);
});
