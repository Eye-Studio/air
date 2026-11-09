import assert from 'node:assert/strict';
import {decodeHalf} from '../dof-prefilter-gpu.mjs';

export function compareIndirectHalfFrames(reference,candidate){
  assert.ok(Buffer.isBuffer(reference)&&Buffer.isBuffer(candidate)&&reference.length===candidate.length&&reference.length>0&&reference.length%8===0);
  let maxUlp=0,maxAbsolute=0,difference=0,energy=0,changed=0,positive=0;
  for(let at=0;at<reference.length;at+=2){
    const a=reference.readUInt16LE(at),b=candidate.readUInt16LE(at),x=decodeHalf(a),y=decodeHalf(b);
    assert.ok(Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&y>=0);
    if(at%8===6){assert.equal(a,b);assert.equal(x,7.25);continue;}
    const delta=Math.abs(x-y);maxUlp=Math.max(maxUlp,Math.abs(a-b));maxAbsolute=Math.max(maxAbsolute,delta);difference+=delta;energy+=x;
    if(a!==b)changed++;if(x>1e-5)positive++;
  }
  assert.ok(energy>0&&positive>50&&[difference,energy].every(Number.isFinite));
  return {maxUlp,maxAbsolute,difference,energy,relativeL1:difference/energy,changed,positive,passed:maxUlp<=1};
}
