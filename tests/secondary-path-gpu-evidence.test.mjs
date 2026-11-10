import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySecondaryPathEvidence} from '../tools/pack-secondary-path-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/secondary-path-air-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'3f0f2d66f965a2d683518962f2b0bb154c36da19f2b9154474635b8648ade418');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

test('actual stored-leg GPU policy has three physical corrections and five unchanged controls',async()=>{
  const result=await verifySecondaryPathEvidence(read);
  assert.deepEqual(result,JSON.parse(Buffer.from(files['summary.json'])));
  assert.equal(result.results.filter(c=>c.changed).length,3);assert.equal(result.results.length,8);
});
test('a new output hash cannot disguise an incorrect finite-air result',async()=>{
  const key='finite-ground-from-orbit-corrected.bin',bytes=Buffer.from(await read('probe/'+key));bytes[0]^=1;
  const report=JSON.parse(await read('probe/report.json'));report.pins[key]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySecondaryPathEvidence(name=>name==='probe/report.json'?Buffer.from(JSON.stringify(report))
    :name==='probe/'+key?bytes:read(name)),error=>error.name==='AssertionError'&&error.message.length<1500);
});
