import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');

/** Restore only the reviewed IO-cache edit for immutable earlier CPU receipts. */
export function restorePreSamplerRoundoff(input){
  let s=input.toString().replaceAll('\r\n','\n');
  if(!s.includes('const rescaled = previous && lengths.some'))return s;
  assert.equal(sha(s),'5bb446ea60dd860f6f96f63b214fa58b9d299c1eb6f9d5d692bd461f55409546');
  s=s.replace('a, b, fovDegrees, aspect];','a, b, fovDegrees, aspect, ...lengths];');
  s=s.replace(`        // Rotation roundoff must not turn a 100ms IO hint into per-frame ray work.
        const rescaled = previous && lengths.some((value, i) =>
          Math.abs(value - previous.lengths[i]) > 1e-12 * Math.max(value, previous.lengths[i]));
`,'');
  s=s.replace('|| jump || turn || rescaled;','|| jump || turn;');
  s=s.replace('directions, lengths, identity, query:','directions, identity, query:');
  assert.equal(sha(s),'095d5a0dff0db86ad87ebaf9bb414c6b74a86d1fa6d77ead22caac9d661ba4ac');
  return s;
}
