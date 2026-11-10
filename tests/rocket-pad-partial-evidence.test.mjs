import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unpackRocketPadPartial,verifyRocketPadPartial} from '../tools/rocket-pad-partial-evidence.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const base=new URL('../docs/evidence/rocket-idle-attribution-20261111/',import.meta.url);
const bytes=await readFile(new URL('partial.json.gz',base));
assert.equal(hash(bytes),'1e13f96a21d8d88c0c824723f053f97161412421b6d29cd5c8222f2c6ce12e77');
const capsule=unpackRocketPadPartial(bytes);

test('failed overall capture retains independently decodable partial core timings, never a passed qualification',async()=>{
  const result=verifyRocketPadPartial(capsule);
  const saved=JSON.parse(await readFile(new URL('summary.json',base)));
  const {gzipBytes,gzipSha256,...expected}=saved;
  assert.deepEqual(result,expected);assert.equal(result.passed,false);
  assert.equal(gzipBytes,bytes.length);assert.equal(gzipSha256,hash(bytes));
  assert.equal(result.samplesPerMode,48);assert.ok(result.groupedMedianMs>0);
});

test('rehashed timestamp and owner-status changes do not turn a failed capture into accepted evidence',()=>{
  for(const [name,change]of[
    ['owner.json',b=>Buffer.from(JSON.stringify({...JSON.parse(b),code:0,passed:true}))],
    ['probe/queued-profile-resident-20-grouped.bin',b=>{b.writeBigUInt64LE(0n,8);return b;}],
  ]){
    const c=structuredClone(capsule),p=c.entries[name];const b=change(Buffer.from(p.base64,'base64'));
    c.entries[name]={bytes:b.length,sha256:hash(b),base64:b.toString('base64')};
    assert.throws(()=>verifyRocketPadPartial(c));
  }
});
