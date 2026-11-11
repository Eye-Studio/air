import assert from 'node:assert/strict';
import {interval} from '../engine/world/f32-coordinate-interval.mjs';

export function pointGpuBoundsFixture(contexts){
  assert.equal(contexts.length,2186);
  const rows=contexts.map(c=>{
    const time=interval(c.t0,c.t1),samples=[0,.13,.5,.81,1].map(a=>Math.fround(c.t0+(c.t1-c.t0)*a));
    assert.equal(c.frame.length,32);assert.equal(c.origin.length,3);assert.equal(c.direction.length,3);
    return{name:c.name,frame:c.frame,origin:c.origin,direction:c.direction,t0:c.t0,t1:c.t1,time,samples};
  });
  const data=new Float32Array(rows.length*48);
  rows.forEach((c,i)=>data.set([...c.frame,...c.origin,0,...c.direction,0,...c.samples.slice(0,4),c.samples[4],c.time.min,c.time.max,0],i*48));
  return{rows,input:Buffer.from(data.buffer)};
}

export function checkPointGpuBounds(fixture,actual){
  assert.equal(actual.length,fixture.rows.length*96);let bounded=0,unknown=0,enclosed=0,maxWidth=0;
  fixture.rows.forEach((c,i)=>{
    const at=i*96,[x0,x1,y0,y1]=[0,4,8,12].map(k=>actual.readFloatLE(at+k)),valid=x0<=x1&&y0<=y1;
    assert.ok([x0,x1,y0,y1].every(Number.isFinite));
    if(valid){bounded++;maxWidth=Math.max(maxWidth,x1-x0,y1-y0);}else{unknown++;assert.deepEqual([x0,x1,y0,y1],[1,-1,1,-1]);}
    for(let k=0;k<5;k++){
      const xy=at+16+k*16,x=actual.readFloatLE(xy),y=actual.readFloatLE(xy+4);
      assert.ok(Number.isFinite(x)&&Number.isFinite(y));assert.equal(actual.readFloatLE(xy+8),c.samples[k]);assert.equal(actual.readFloatLE(xy+12),1);
      if(valid){assert.ok(x0<=x&&x<=x1&&y0<=y&&y<=y1,`context${i}/${c.name}/sample${k} (${x},${y}) outside (${x0},${x1},${y0},${y1})`);enclosed++;}
    }
    if(c.name==='zero-angle-unknown')assert.equal(valid,true,'Explicit quotient branch must admit zero angle');
    if(c.name==='behind-unknown')assert.equal(valid,false,'Behind-body unsupported domain remains unknown');
  });
  assert.ok(bounded>0&&unknown>0);return{contexts:fixture.rows.length,bounded,unknown,enclosed,maxWidth};
}
