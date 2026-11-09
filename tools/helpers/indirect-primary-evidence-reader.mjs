import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function readIndirectPrimaryEvidence(label='profile-qualified'){
  const root=new URL('../../docs/evidence/indirect-primary-frame-20261109/',import.meta.url);
  const index=JSON.parse(readFileSync(new URL('index.json',root))),run=index.runs[label];
  assert.ok(run?.profilePoisoned&&run.qualifiedCoverage);
  const read=name=>{
    const pin=run.artifacts[name];assert.ok(pin);assert.match(pin.file,/^blobs\/[a-f0-9]{64}\.gz$/);
    assert.ok(Number.isSafeInteger(pin.bytes)&&pin.bytes>0&&pin.bytes<=32*1024*1024);
    const stored=readFileSync(new URL(pin.file,root));assert.equal(stored.length,pin.storedBytes);assert.equal(sha(stored),pin.storedSha256);
    const bytes=gunzipSync(stored,{maxOutputLength:pin.bytes});assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
  };
  return {read,index,report:JSON.parse(read('report.json'))};
}
