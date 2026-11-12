import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyStartupPriority} from '../tools/startup-priority-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/startup-priority-20261112/',import.meta.url),[
  ['../terrain-first-sun-full-rhi-20261112/capture.json.gz','8297f247ae6a88e444ff3b13cf7513f0a801b5c3a697ebf0684c8637fffc7af5'],
]);
const read=async name=>e.blob(e.archive.cases.startup.files[name]);
test('actual isolated renderer has strict presentation priority and twelve unchanged images',async()=>{
  const result=await verifyStartupPriority(read);assert.deepEqual(result,e.manifest.result);
  assert.equal(result.priority.apiIntervals,64);assert.equal(result.imagesCompared,12);assert.equal(result.priority.mandatoryBeforeReflection,true);
  assert.equal(result.priority.overlaps.length,0);
});
test('changed renderer source, API event identity or image cannot reuse startup evidence',async()=>{
  for(const name of ['renderer-source/rhi/webgpu.js','probe/compilation-timeline.json','probe/view-ground.rgba']){
    let bytes=Buffer.from(await read(name));
    if(name.endsWith('.json')){const value=JSON.parse(bytes);value.events[1].startMs++;bytes=Buffer.from(JSON.stringify(value));}
    else bytes[100]^=1;
    await assert.rejects(()=>verifyStartupPriority(async n=>n===name?bytes:read(n)));
  }
});
