import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySecondaryGlassFrame} from '../tools/pack-secondary-glass-frame-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/secondary-glass-air-frame-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'620a5a83a0dbba6b30918e19158ce136a3fb3514bf684dced741a46ec9e15f2e');
const files=unzipSync(archive),index=JSON.parse(Buffer.from(files['index.json']));
const read=async name=>{const pin=index.entries[name];assert.ok(pin,name);const bytes=Buffer.from(files['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;};

test('actual atmospheric torus Glass stages preserve geometry and depth with nonvacuous air corrections',async()=>{
  const result=await verifySecondaryGlassFrame(read);
  assert.deepEqual(result,JSON.parse(Buffer.from(files['summary.json'])));
  assert.deepEqual(result.witnesses,{glassPixels:3487,skyLegs:2312,finiteLegs:8149,changedRgb:1198});
});
test('rehashed physical radius metadata cannot mislabel the authored test as the production orbit',async()=>{
  const f=JSON.parse(await read('probe/fixture.json'));f.qaAltitude=200000;
  const bytes=Buffer.from(JSON.stringify(f)),report=JSON.parse(await read('probe/report.json'));
  report.pins['fixture.json']={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySecondaryGlassFrame(name=>name==='probe/report.json'?Buffer.from(JSON.stringify(report))
    :name==='probe/fixture.json'?bytes:read(name)),error=>error.name==='AssertionError');
});
