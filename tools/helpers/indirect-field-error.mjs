import assert from 'node:assert/strict';
import {decodeHalf} from '../dof-prefilter-gpu.mjs';

export const INDIRECT_FIELD_LIMITS=Object.freeze({relativeL1:.02,maxRelative:.05,darkFloor:.01});
export function summarizeIndirectFieldError(reference,candidate,material){
  assert.ok(Buffer.isBuffer(reference)&&Buffer.isBuffer(candidate)&&Buffer.isBuffer(material));
  assert.ok(reference.length>0&&reference.length%8===0);assert.equal(reference.length,candidate.length);assert.equal(material.length,reference.length);
  const groups=Object.fromEntries(['all','floor','house','other'].map(k=>[k,{pixels:0,energy:0,difference:0,maxRelative:0,changed:0}]));
  for(let pixel=0;pixel<reference.length/8;pixel++){
    const flags=decodeHalf(material.readUInt16LE(pixel*8+4)),id=decodeHalf(material.readUInt16LE(pixel*8+6));
    assert.ok(Number.isInteger(flags)&&flags>=0&&Number.isFinite(id));
    const kind=flags&1?'floor':flags===0&&id<0?'house':'other';
    for(const key of ['all',kind])groups[key].pixels++;
    for(let c=0;c<4;c++){
      const at=pixel*8+c*2,a=reference.readUInt16LE(at),b=candidate.readUInt16LE(at),x=decodeHalf(a),y=decodeHalf(b);
      assert.ok(Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&y>=0);
      if(c===3){assert.equal(a,b);assert.equal(x,7.25);continue;}
      for(const key of ['all',kind]){const g=groups[key];g.energy+=x;g.difference+=Math.abs(x-y);
        g.maxRelative=Math.max(g.maxRelative,Math.abs(x-y)/Math.max(x,INDIRECT_FIELD_LIMITS.darkFloor));if(a!==b)g.changed++;}
    }
  }
  for(const g of Object.values(groups)){
    assert.ok([g.energy,g.difference,g.maxRelative].every(Number.isFinite));
    g.relativeL1=g.energy>0?g.difference/g.energy:g.difference===0?0:Infinity;
    g.passed=g.pixels>50&&g.energy>1e-4&&g.relativeL1<=INDIRECT_FIELD_LIMITS.relativeL1&&g.maxRelative<=INDIRECT_FIELD_LIMITS.maxRelative;
  }
  return{groups,limits:INDIRECT_FIELD_LIMITS,passed:Object.values(groups).every(g=>g.passed)&&groups.all.changed>50};
}
