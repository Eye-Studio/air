import assert from 'node:assert/strict';

const states = [
  [[4,17,0,0],[4,19,0,0],[4,23,0,0],[4,31,0,0],[4,31,3,0]],
  [[4,19,2,0]],
  [[4,31,3,0]],
];

/** Changed numeric bounds must enclose every retained scalar channel, not
 * compare equal to deliberately looser old intervals. State checks stay strict. */
export function checkReliefSplitSamples(work,referenceActual){
  checkReliefSplitChannels(work);
  assert.equal(referenceActual.length,work.length/96*240);let bounded=0,enclosed=0;
  for(let row=0;row<work.length/96;row++){
    const at=row*96,policy=work.readUInt32LE(at+64);assert.ok(policy===0||policy===2);
    if(!policy)continue;bounded++;
    for(let sample=0;sample<5;sample++)for(let channel=0;channel<8;channel++){
      const value=referenceActual.readFloatLE(row*240+80+sample*32+channel*4);
      assert.ok(Number.isFinite(value)&&value>=work.readFloatLE(at+channel*8)&&value<=work.readFloatLE(at+channel*8+4),`Sample enclosure ${row}/${sample}/${channel}`);
      enclosed++;
    }
  }
  assert.ok(bounded>0);return {contexts:work.length/96,bounded,unknown:work.length/96-bounded,enclosed};
}

/** Structural admission independent of numerical agreement with an old graph. */
export function checkReliefSplitChannels(work){
  assert.ok(Buffer.isBuffer(work)&&work.length>0&&work.length%96===0);
  for(let at=0;at<work.length;at+=96){
    const policy=work.readUInt32LE(at+64);assert.ok(policy<=2);
    assert.deepEqual([68,72,76].map(k=>work.readUInt32LE(at+k)),[0,0,0]);
    const state=[80,84,88,92].map(k=>work.readUInt32LE(at+k));
    assert.ok(states[policy].some(s=>s.every((v,i)=>v===state[i])));
    const used=policy===1?[0,2,3,4,5]:policy===2?[0,1,2,3,4,5,6,7]:[];
    for(let k=0;k<8;k++){
      const pair=[work.readFloatLE(at+k*8),work.readFloatLE(at+k*8+4)];
      if(used.includes(k))assert.ok(pair.every(Number.isFinite)&&pair[0]<=pair[1]);
      else assert.deepEqual(pair,[1,-1]);
    }
    if(policy===1){assert.deepEqual([work.readFloatLE(at+24),work.readFloatLE(at+28)],[0,0]);assert.deepEqual([work.readFloatLE(at+40),work.readFloatLE(at+44)],[1,1]);}
  }
}

/** CPU artifact check only. The reference is the trusted 240B/row monolithic
 * actual output; this proves byte/state agreement, not reference correctness,
 * dispatch execution, visibility, or performance. Supports any nonempty count.
 */
export function checkReliefSplit(work, referenceActual) {
  assert.ok(Buffer.isBuffer(work) && Buffer.isBuffer(referenceActual), 'Split and reference must be Buffers');
  assert.ok(work.length > 0 && work.length % 96 === 0, 'Split rows must be nonempty exact 96-byte records');
  assert.ok(referenceActual.length > 0 && referenceActual.length % 240 === 0,
    'Reference rows must be nonempty exact 240-byte records');
  const contexts = work.length / 96;
  assert.equal(referenceActual.length / 240, contexts, 'Split/reference context count mismatch');
  const counts = {contexts, opaque:0, poly:0, unknown:0, stageMaskCounts:{}};
  for (let i = 0; i < contexts; i++) {
    const at = i * 96, reference = i * 240;
    assert.ok(work.subarray(at, at + 80).equals(referenceActual.subarray(reference, reference + 80)),
      `Split bound bytes differ at context ${i}`);
    const policy = work.readUInt32LE(at + 64);
    assert.ok(policy <= 2, `Invalid split policy ${policy} at context ${i}`);
    const state = [80,84,88,92].map(offset => work.readUInt32LE(at + offset));
    assert.ok(states[policy].some(allowed => allowed.every((v,j) => v === state[j])),
      `Invalid split state [${state}] for policy ${policy} at context ${i}`);
    counts[policy === 1 ? 'opaque' : policy === 2 ? 'poly' : 'unknown']++;
    counts.stageMaskCounts[state[1]] = (counts.stageMaskCounts[state[1]] ?? 0) + 1;
  }
  return counts;
}
