import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySecondaryWaterAirEvidence} from '../tools/pack-secondary-water-air-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/secondary-water-air-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'445f042c116176fd93f54a75a879a9aebf0c7b34056729e8ea85e88534151fd3');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

test('actual wet Glass sky/Beer/Fresnel and underwater air exclusion have ten GPU cases',async()=>{
  const result=await verifySecondaryWaterAirEvidence(read);
  assert.deepEqual(result,JSON.parse(await read('summary.json')));
  assert.equal(result.cases.length,10);assert.equal(result.changed,6);assert.equal(result.beer,8);
});

test('a rehashed underwater output cannot masquerade as medium ownership proof',async()=>{
  const key='underwater-parent-no-air-corrected.bin',bytes=Buffer.from(await read('probe/'+key));
  bytes.writeFloatLE(1,0);const report=JSON.parse(await read('probe/report.json'));
  report.pins[key]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySecondaryWaterAirEvidence(name=>name==='probe/'+key?bytes:
    name==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(name)),error=>error.name==='AssertionError');
});

test('rehashed candidate source cannot silently remove the water-medium guard',async()=>{
  const key='corrected.wgsl',source=(await read('probe/'+key)).toString();
  const modified=Buffer.from(source.replace('if (waterContains(origin)) { return sceneCol; }',''));
  assert.notEqual(modified.length,Buffer.byteLength(source));
  const report=JSON.parse(await read('probe/report.json'));report.pins[key]={bytes:modified.length,sha256:sha(modified)};
  await assert.rejects(verifySecondaryWaterAirEvidence(name=>name==='probe/'+key?modified:
    name==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(name)),error=>error.name==='AssertionError');
});
