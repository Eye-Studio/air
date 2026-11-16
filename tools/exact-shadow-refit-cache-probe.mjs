import {performance} from 'node:perf_hooks';
import {createCharacterShadowBvh} from '../engine/character/shadow-bvh.mjs';
import {createExactShadowRefitCache} from '../engine/character/exact-shadow-refit-cache.mjs';

// Synthetic CPU cost only: not astronaut geometry, browser FPS or GPU timing.
const triangles=30000;
const positions=new Float32Array((triangles+2)*3),uvs=new Float32Array((triangles+2)*2);
const indices=new Uint32Array(triangles*3);
const model=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
for(let i=0;i<positions.length;i++)positions[i]=Math.sin(i*.31);
for(let i=0;i<triangles;i++)indices.set([i,i+1,i+2],i*3);
const raw=createCharacterShadowBvh(positions,indices),owned=createCharacterShadowBvh(positions,indices);
const cached=createExactShadowRefitCache((...args)=>owned.refit(...args));
for(const moving of [false,true]){
  const timings=[[],[]];
  for(let frame=-20;frame<100;frame++){
    if(moving)model[12]=frame;
    for(const variant of (frame%2?[1,0]:[0,1])){
      const start=performance.now();
      if(variant)cached.refit(positions,uvs,model);else raw.refit(positions,uvs,model);
      if(frame>=0)timings[variant].push(performance.now()-start);
    }
  }
  const stats=timings.map(values=>{
    values.sort((a,b)=>a-b);return {medianMs:values[50],p95Ms:values[95]};
  });
  console.log(JSON.stringify({scope:'synthetic CPU only',triangles,moving,raw:stats[0],cached:stats[1],cache:cached.getStats()}));
}
