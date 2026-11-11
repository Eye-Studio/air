import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {specializeSinglePointReliefSource} from '../shaders/webgpu/single-point-relief-source.mjs';
import {specializeOverviewReliefSource} from '../shaders/webgpu/overview-relief-source.mjs';

const change=`      // The camera delta is exactly zero throughout the actor rectangle.
      // LocalTrace certifies a smaller rectangle wholly inside this support;
      // its existing reach limits the step before the camera moat can vary.
      let actorCoordinate = pointHeightCoordinate(actorFrame, pos);
      let actorLast = vec2f(actorFrame.east.w, actorFrame.north.w) - vec2f(1.0);
      if (all(actorCoordinate >= vec2f(0.0)) && all(actorCoordinate <= actorLast)) {
        localDescriptor = d;
      }
`;
test('only the actor-domain selector changes; field, local derivative and traversal remain pinned',async()=>{
  const source=readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
  assert.equal(source.split(change).length,2);
  assert.equal(createHash('sha256').update(source.replace(change,'')).digest('hex'),
    '9346871994b4209ede283f3fddce3942197809cddd9b666245c5b71776afb264');
  const h=await loadRayTransport('direct'),wgsl=h.ray.createGlobalReliefWGSL();
  const fn=n=>h.builder.functionRange(wgsl,n).text;
  assert.match(fn('globalReliefPointActorMask'),/max\(max\(-coordinate, coordinate - last\), vec2f\(0\.0\)\)/);
  assert.match(fn('globalReliefPointLocalTrace'),/let blendAxes =/);
  assert.match(fn('globalReliefPointLocalTrace'),/return vec3f\(sqrt\(1\.0 \+ slope \* slope\) \* 1\.001, reach, 0\.0\)/);
  assert.match(fn('intersectGlobalReliefDistance'),/min\(abs\(f\) \/ rate \* factor, trace.z \/ rdLen\)/);
});

test('accepted local rectangles remain within zero camera-mask support, including transition belts',()=>{
  let witnesses=0,blendWitnesses=0;
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  for(const width of [4,5,17,513,1025])for(const height of [4,9,513]){
    const last=[width-1,height-1];
    for(const x of [.125,.126,.5,1.5,width-1.5,width-1.126,width-.5])
      for(const y of [.126,.5,1.5,height-1.5,height-.5]){
        const p=[x,y],lower=p.map((v,i)=>clamp(Math.floor(v)-1,0,last[i]-3)),upper=lower.map(v=>v+3);
        if(p.some((v,i)=>v-lower[i]<=.125||upper[i]-v<=.125))continue;
        assert.ok(lower.every(v=>v>=0));assert.ok(upper.every((v,i)=>v<=last[i]));
        for(const t of [0,.125,.5,.875,1])for(const u of [0,.5,1]){
          const q=[lower[0]+3*t,lower[1]+3*u];
          const outside=q.map((v,i)=>Math.max(-v,v-last[i],0));
          assert.equal(Math.hypot(...outside),0);
        }
        witnesses++;
        if(lower.some((v,i)=>v<4||upper[i]>last[i]-4))blendWitnesses++;
      }
  }
  assert.ok(witnesses>100);assert.ok(blendWitnesses>50);
});

test('new strict pins preserve exact v1/v3 outputs and reject altered domain guards',async()=>{
  const h=await loadRayTransport('direct'),source=h.ray.createGlobalReliefWGSL(),before=source.replace(change,'');
  for(const specialize of [specializeSinglePointReliefSource,specializeOverviewReliefSource]){
    const output=specialize(source,h.builder.functionRange);
    assert.equal(output,specialize(before,h.builder.functionRange));
    assert.doesNotMatch(output,/actorCoordinate/);
    assert.throws(()=>specialize(source.replace('actorCoordinate >= vec2f(0.0)','actorCoordinate >= vec2f(-1.0)'),h.builder.functionRange));
  }
});
