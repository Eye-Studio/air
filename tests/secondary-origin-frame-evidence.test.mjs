import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySecondaryOriginFrame} from '../tools/pack-secondary-origin-frame-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const raw=await readFile(new URL('../docs/evidence/secondary-origin-point-frame-20261110/gpu.zip',import.meta.url));
assert.equal(sha(raw),'3ee7b3625fe087226eef6c1df67094a248c28d814fbba9f14ce9aa5703b60083');
const zip=unzipSync(raw),index=JSON.parse(Buffer.from(zip['index.json']));
const read=async name=>{
  const pin=index.entries[name];assert.ok(pin,name);const bytes=Buffer.from(zip['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};

test('real v3 dry full core preserves geometry/lit base and qualifies corrected reflected HDR and cost',async()=>{
  const result=await verifySecondaryOriginFrame(read);
  assert.deepEqual(result,JSON.parse(Buffer.from(zip['summary.json'])));
  assert.equal(result.selfEqualBuffers,84);assert.equal(result.crossEqualBuffers,10);
  assert.equal(result.withinFivePercent,true);
  assert.deepEqual(result.changes,[{terrain:'resident',5:2337,9:2337},{terrain:'relief-only',5:2335,9:2335}]);
});

test('rehashed candidate base substitution cannot be disguised as intentional secondary HDR change',async()=>{
  const key='resident-single-point-v3-secondary-origin-0-4.bin',bytes=Buffer.from(await read('probe/'+key));bytes.fill(0);
  const report=JSON.parse(await read('probe/report.json'));report.pins[key]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySecondaryOriginFrame(name=>name==='probe/report.json'?Buffer.from(JSON.stringify(report))
    :name==='probe/'+key?bytes:read(name)),error=>error.name==='AssertionError'&&error.message.length<1500);
});
