import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {qualifyRead} from '../tools/pack-direct-shadow-frame-evidence.mjs';
const archive=readFileSync(new URL('../docs/evidence/direct-shadow-dispatch-20261110/qualification.zip',import.meta.url));
assert.equal(archive.length,12542259);
assert.equal(createHash('sha256').update(archive).digest('hex'),'9cb5d893e7d15c76ca62c37f107e87f346961f72ad97e165305bca65dce2c098');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
test('pixel query dispatch matches all canonical outputs but noisy timings cannot authorize promotion',async()=>{
  const result=await qualifyRead(read);
  assert.equal(result.headlampWitnessChannels,183821);assert.equal(result.promotionAccepted,false);
  assert.equal(JSON.parse(await read('summary.json')).promotionAccepted,false);
  const report=JSON.parse(await read('report.json'));assert.equal(report.variant,'dispatch');
  assert.equal(report.stageProfiles.length,2);
  const soft=report.records.filter(r=>r.mode===2&&r.name==='candidate').map(r=>r.gpuMs);
  assert.ok(Math.max(...soft)>Math.min(...soft)*5,'Retain the actual unstable measurements');
  const load=JSON.parse(await read('after-probe-gpu-load.json'));
  assert.match(load.Name,/pid_31816_/);assert.equal(load.UtilizationPercentage,69);
});
test('stage costs reconstruct from raw GPU timestamps, including legitimate quantized zeros',async()=>{
  const result=await qualifyRead(read);
  assert.equal(result.stageProfiles[0].stages.length,20);
  assert.ok(result.stageProfiles.some(p=>p.stages.some(s=>s.ms===0)));
  assert.ok(result.stageProfiles.every(p=>p.stages.filter(s=>s.id==='directShadowBody').length===4));
  const naga=JSON.parse(readFileSync(new URL('../docs/evidence/direct-shadow-dispatch-20261110/naga.json',import.meta.url)));
  assert.equal(naga.modules.length,2);
  for(const module of naga.modules){
    assert.equal(module.sha256,createHash('sha256').update(await read(module.file)).digest('hex'));
    assert.equal(module.exitCode,0);assert.match(module.stdout,/PASS Naga; no GPU/);
  }
});
