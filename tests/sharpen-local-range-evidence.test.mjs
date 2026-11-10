import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyBrightSourcePresentation} from '../tools/pack-bright-source-presentation-evidence.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/sharpen-local-range-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'1e6c32c23ecb0266433108e3a29824318ea533e8f9822c09b3c674a31f658f8d');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

test('actual shared 35% sharpening no longer creates dark source rims with DOF off and finite HDR input',async()=>{
  const result=await verifyBrightSourcePresentation(read,{post:true});
  assert.deepEqual(result,JSON.parse(await read('summary.json')));
});

test('rehashed post output cannot hide an out-of-range HDR rim',async()=>{
  const key='finite-disk-post.bin',bytes=Buffer.from(await read('after/probe/'+key));bytes.writeUInt16LE(0,0);
  const report=JSON.parse(await read('after/probe/report.json'));report.pins[key]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifyBrightSourcePresentation(name=>name==='after/probe/'+key?bytes:
    name==='after/probe/report.json'?Buffer.from(JSON.stringify(report)):read(name),{post:true}),error=>error.name==='AssertionError');
});
