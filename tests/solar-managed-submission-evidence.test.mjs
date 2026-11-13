import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('managed submission GPU archive retains exact reset and geometry-sensitive reuse controls',()=>{
 const archive=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-submission-20261114/gpu.zip',import.meta.url)));
 const report=JSON.parse(Buffer.from(archive['report.json']));
 assert.equal(report.passed,true);assert.equal(report.managedSubmission,true);
 assert.equal(report.contentMutation,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,28);
 for(const name of ['rhi__solar-history-submission.mjs','rhi__solar-cycle-history.mjs'])
  assert.ok(archive[name]?.length>100);
 for(let step=0;step<28;step++){
  const row=report.records[step],raw=Buffer.from(archive[step+'.bin']);
  assert.equal(raw.length,1536);assert.equal(row.reset,[0,13,26].includes(step));
  assert.equal(row.reuse,[12,25].includes(step));let maximum=0;
  for(let y=0;y<3;y++)for(let x=0;x<2;x++)for(let c=0;c<4;c++){
   const offset=y*256+x*8+c*2,a=raw.readUInt16LE(offset),b=raw.readUInt16LE(768+offset);
   assert.ok(a<0x7c00&&b<0x7c00);maximum=Math.max(maximum,Math.abs(a-b));
  }
  assert.equal(row.maxHalfSteps,maximum);assert.ok(maximum<=1);if(row.reset)assert.equal(maximum,0);
 }
 assert.notDeepEqual(Buffer.from(archive['12.bin']).subarray(0,768),Buffer.from(archive['25.bin']).subarray(0,768));
});
