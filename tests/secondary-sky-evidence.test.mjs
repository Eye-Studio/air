import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySecondarySkyEvidence} from '../tools/pack-secondary-sky-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/secondary-sky-origin-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'e154207aa131b6c1024696acfeadb6f698d557ce72732991d81c233783e92000');
const zip=unzipSync(archive),read=async name=>{assert.ok(zip[name],name);return Buffer.from(zip[name]);};

test('executed secondary sky follows its origin with exact relocated-camera reference in five GPU cases',async()=>{
  const result=await verifySecondarySkyEvidence(read);
  assert.equal(result.results.length,5);assert.ok(result.results.every(row=>row.maxRelative===0&&row.changed===6144));
});

test('secondary sky receipt cannot hide changed GPU output behind a new output pin',async()=>{
  const name='ground-from-orbit-actual.bin',bytes=Buffer.from(await read('probe/'+name));bytes[0]^=1;
  const report=JSON.parse(await read('probe/report.json'));report.pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySecondarySkyEvidence(key=>key==='probe/report.json'?Buffer.from(JSON.stringify(report))
    :key==='probe/'+name?bytes:read(key)),/AssertionError/);
});
