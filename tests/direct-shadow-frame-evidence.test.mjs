import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {qualifyRead} from '../tools/pack-direct-shadow-frame-evidence.mjs';
const archive=readFileSync(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip',import.meta.url));
assert.equal(archive.length,12512765);
assert.equal(createHash('sha256').update(archive).digest('hex'),'2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
test('retained full Earth Direct owner is exact but rejects the soft-shadow performance regression',async()=>{
  const result=await qualifyRead(read);
  assert.equal(result.headlampWitnessChannels,183821);
  assert.equal(result.timing.accepted,false);
  const soft=result.timing.modes.find(m=>m.mode===2);
  assert.equal(soft.accepted,false);assert.ok(soft.candidate.gpuMs>soft.baseline.gpuMs*3);
  assert.equal(result.compiles.length,15);
});
test('timing claims must match actual archived GPU timestamp words',async()=>{
  const report=JSON.parse(await read('report.json'));report.records[0].gpuMs+=1;
  await assert.rejects(qualifyRead(name=>name==='report.json'?Buffer.from(JSON.stringify(report)):read(name)),/raw timestamps/);
});
