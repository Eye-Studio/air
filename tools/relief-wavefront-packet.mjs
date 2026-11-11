import assert from 'node:assert/strict';
import {interval} from '../engine/world/f32-coordinate-interval.mjs';

/** Preserve ray origins/directions, enclosing host split endpoints in F32. */
export function packReliefWavefront(batch, rays, bases) {
  const bytes=Buffer.alloc(batch.length*96);
  batch.forEach((q,i)=>{
    const ray=rays[q.ray], time=interval(q.lo,q.hi), at=i*96;
    assert.ok(ray && ray.origin.length===3 && ray.direction.length===3);
    [...ray.origin,0,...ray.direction,0,time.min,time.max,0,0].forEach((v,j)=>{
      assert.ok(Number.isFinite(v)); bytes.writeFloatLE(v,at+j*4);
    });
    bases.forEach((v,j)=>bytes.writeUInt32LE(v,at+48+j*4));
  });
  return bytes;
}

export function decodeReliefWavefront(batch, bytes) {
  assert.equal(bytes.length,batch.length*96);
  return batch.map((q,i)=>{
    const at=i*96, policy=bytes.readUInt32LE(at+64), state=[80,84,88,92].map(k=>bytes.readUInt32LE(at+k));
    assert.ok(policy<=2 && state[0]===4 && state[3]===0 && (state[1]&16)!==0);
    if(policy===1)assert.deepEqual(state,[4,19,2,0]);
    if(policy===2)assert.deepEqual(state,[4,31,3,0]);
    const lo=bytes.readFloatLE(at),hi=bytes.readFloatLE(at+4);
    if(policy)assert.ok(Number.isFinite(lo)&&Number.isFinite(hi)&&lo<=hi);
    return {epoch:q.epoch,id:q.id,status:policy?'known':'unknown',lo,hi};
  });
}
