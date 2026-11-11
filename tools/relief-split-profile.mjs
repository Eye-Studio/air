import assert from 'node:assert/strict';
export const reliefSplitPasses=Object.freeze(['radial','actor','parent','camera','compose']);
export function decodeReliefSplitTimestamps(bytes){
  assert.ok(Buffer.isBuffer(bytes)&&bytes.length===80,'Ten timestamp words required');
  const t=Array.from({length:10},(_,i)=>bytes.readBigUInt64LE(i*8));
  for(let i=1;i<t.length;i++)assert.ok(t[i]>=t[i-1],'Inter-stage timestamps must be ordered');
  const ms={};let sum=0n;
  reliefSplitPasses.forEach((name,i)=>{const d=t[i*2+1]-t[i*2];sum+=d;ms[name]=Number(d)/1e6;});
  const total=t[9]-t[0];assert.ok(total>=sum);ms.total=Number(total)/1e6;return ms;
}
export function checkReliefMissingCamera(work,reference){
  assert.ok(work.length>0&&work.length%96===0);assert.equal(reference.length,work.length/96*240);
  let suppressed=0,opaque=0,unknown=0;
  for(let i=0;i<work.length/96;i++){
    const at=i*96,ref=i*240,policy=work.readUInt32LE(at+64),expected=reference.readUInt32LE(ref+64),state=[80,84,88,92].map(k=>work.readUInt32LE(at+k));
    assert.equal(state[0],4);assert.equal(state[3],0);assert.equal(state[1]&8,0,'Missing camera must not claim camera stage');
    if(expected===1){assert.equal(policy,1);assert.ok(work.subarray(at,at+80).equals(reference.subarray(ref,ref+80)));assert.deepEqual(state,[4,19,2,0]);opaque++;}
    else{
      assert.equal(policy,0);for(let j=0;j<8;j++)assert.deepEqual([work.readFloatLE(at+j*8),work.readFloatLE(at+j*8+4)],[1,-1]);
      assert.deepEqual([68,72,76].map(k=>work.readUInt32LE(at+k)),[0,0,0]);
      assert.ok([[4,17,0,0],[4,19,0,0],[4,23,0,0],[4,23,3,0]].some(s=>s.every((v,k)=>v===state[k])));
      if(expected===2){assert.deepEqual(state,[4,23,3,0]);suppressed++;}else{assert.equal(expected,0);unknown++;}
    }
  }
  return{suppressed,opaque,unknown};
}
