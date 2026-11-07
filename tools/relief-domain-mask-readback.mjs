import { coreGridPoison } from './relief-core-grid-cases.mjs';
const check = (ok, text) => { if (!ok) throw Error('Domain mask readback: ' + text); };
const bytes = (b, n) => Buffer.isBuffer(b) && !(b.buffer instanceof SharedArrayBuffer) && b.length === n;
export function analyzeReliefDomainMaskCompletion({ completion, admission, roots, reference, recovery, canonicalStats }, { missingFast = false } = {}) {
  check(bytes(admission,16) && bytes(completion,256) && bytes(roots,64) && bytes(reference,64)
    && bytes(recovery,256) && bytes(canonicalStats,256) && typeof missingFast==='boolean', 'Exact fixed-batch packets required');
  const frame = admission.readUInt32LE(0), source = admission.readUInt32LE(4), count = admission.readUInt32LE(8);
  check(frame>0 && source>0 && count===12 && admission.readUInt32LE(12)>0 && admission.readUInt32LE(12)<=128, 'Valid fixed-batch admission required');
  check(completion.subarray(192).equals(coreGridPoison(64)) && recovery.subarray(192).equals(coreGridPoison(64))
    && canonicalStats.subarray(192).equals(coreGridPoison(64))
    && roots.subarray(48).equals(coreGridPoison(16)) && reference.subarray(48).equals(coreGridPoison(16)), 'Output tails changed');
  if(missingFast) check(completion.equals(coreGridPoison(256)), 'Missing-fast completion was written');
  let completed=0, deferred=0, recoveryCalls=0, recoveryLoops=0;
  for(let i=0;i<count;i++) {
    const tags=Array.from({length:4},(_,k)=>completion.readUInt32LE(i*16+k*4));
    const stats=Array.from({length:4},(_,k)=>recovery.readUInt32LE(i*16+k*4));
    check(stats[2]===0 && stats[3]===0 && stats[0]<=1 && stats[1]<=1024, 'Bounded recovery status/pads required');
    const expected=reference.readFloatLE(i*4), actual=roots.readFloatLE(i*4);
    const oldLoops=canonicalStats.readUInt32LE(i*16+4);
    check(canonicalStats.readUInt32LE(i*16)===1 && oldLoops<=1024 && canonicalStats.readUInt32LE(i*16+12)===0,
      'Complete bounded canonical counters required');
    check(Number.isFinite(expected) && (expected===-1 || expected>=0) && Number.isFinite(actual)
      && roots.readUInt32LE(i*4)===reference.readUInt32LE(i*4), 'Final root differs from canonical reference');
    if(!missingFast) check(tags[0]===frame && tags[1]===source && tags[2]===i && (tags[3]===0 || tags[3]===1), 'Completion identity/status differs');
    const ready=!missingFast && tags[3]===1;
    if(ready) {
      check(stats[0]===0 && stats[1]===0,'Completed query ran fallback'); completed++;
    } else {
      check(stats[0]===1 && stats[1]===oldLoops,'Deferred query omitted/changed canonical fallback'); deferred++;
    }
    recoveryCalls+=stats[0]; recoveryLoops+=stats[1];
  }
  return { completed,deferred,recoveryCalls,recoveryLoops,exactRoots:true,performanceAccepted:false };
}
