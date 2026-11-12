import test from 'node:test';
import assert from 'node:assert/strict';
import {boundLodRayMotion as bound} from '../engine/terrain/lod-ray-motion-bounds.mjs';
import {boundLodRootDisplacement} from '../engine/terrain/lod-transversality.mjs';
const point=x=>({min:x,max:x});
test('whole curved radial segments enclose independently evaluated geometric speeds',()=>{
  for(const radius of [1000,6371000])for(const sign of [-1,1]){
    const origin=[radius+100,7,11],direction=[sign,.13,.07];
    const r=bound({origin:origin.map(point),direction:direction.map(point),parameter:{min:0,max:10}});
    assert.equal(r.kind,'radial-motion-bound');assert.equal(r.radialSign,sign);
    for(let i=0;i<=100;i++){
      const p=origin.map((x,k)=>x+direction[k]*i/10),length=Math.hypot(...p);
      const radial=p.reduce((s,x,k)=>s+x*direction[k],0)/length;
      const tangent=Math.hypot(...direction.map((x,k)=>x-radial*p[k]/length));
      assert.ok(radial>=r.radial.min&&radial<=r.radial.max);
      assert.ok(Math.abs(radial)>=r.radialAbsSpeedMin);assert.ok(tangent<=r.tangentSpeedMax);
    }
    const root=boundLodRootDisplacement({...r,heightErrorM:.01,terrainSlopeMax:.1,parameterBudget:1});
    assert.equal(root.kind,'transverse-bound');assert.equal(root.runtimeAdmitted,false);
  }
});
test('bracket spanning closest approach refuses fixed-sign radial admission',()=>{
  const r=bound({origin:[-10,1000,0].map(point),direction:[1,0,0].map(point),parameter:{min:0,max:20}});
  assert.equal(r.kind,'fallback');assert.equal(r.reason,'radial-sign-crossing');
});
test('uncertain fixed-ray component corners remain enclosed over the full bracket',()=>{
  const ro=[{min:1000,max:1000.01},{min:9,max:10},{min:-3,max:-2}];
  const rd=[{min:-1,max:-.99},{min:.1,max:.11},{min:.01,max:.02}];
  const r=bound({origin:ro,direction:rd,parameter:{min:1,max:5}});
  assert.equal(r.kind,'radial-motion-bound');
  for(let mask=0;mask<64;mask++)for(const t of [1,2,3,4,5]){
    const origin=ro.map((x,i)=>mask&(1<<i)?x.max:x.min);
    const direction=rd.map((x,i)=>mask&(1<<(i+3))?x.max:x.min);
    const p=origin.map((x,i)=>x+direction[i]*t),radius=Math.hypot(...p);
    const radial=p.reduce((sum,x,i)=>sum+x*direction[i],0)/radius;
    const tangent=Math.hypot(...direction.map((x,i)=>x-radial*p[i]/radius));
    assert.ok(radial>=r.radial.min&&radial<=r.radial.max);
    assert.ok(Math.abs(radial)>=r.radialAbsSpeedMin);assert.ok(tangent<=r.tangentSpeedMax);
  }
});
test('origin-centre, zero direction, malformed intervals and overflow fail closed',()=>{
  const base={origin:[1000,0,0].map(point),direction:[1,0,0].map(point),parameter:point(0)};
  for(const args of [{}, {...base,origin:[0,0,0].map(point)}, {...base,direction:[0,0,0].map(point)},
    {...base,parameter:{min:2,max:1}}, {...base,parameter:point(-1)}, {...base,origin:[1e300,0,0].map(point)}]){
    assert.equal(bound(args).kind,'fallback');
  }
});
