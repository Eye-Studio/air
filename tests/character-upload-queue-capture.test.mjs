import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('paired zero-upload control preserves data and raw waits without a game performance claim',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/character-upload-queue-20261113/capture.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.diagnosticOnly,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.sequence,['skip','upload','upload','skip','skip','upload']);
  assert.equal(report.warmFrames,8);assert.equal(report.measuredFrames,120);assert.equal(report.size,525056);
  let uploaded=0;
  for(const [index,c]of report.cohorts.entries()){
    assert.equal(c.index,index);assert.equal(c.role,report.sequence[index]);assert.equal(c.frames.length,128);
    const raw=Buffer.from(files['cohort-'+index+'.bin']);assert.equal(raw.length,525056);assert.ok(raw.every(v=>v===0));
    for(const [i,f]of c.frames.entries()){
      assert.equal(f.index,i);assert.equal(f.uploadBytes,c.role==='upload'?525056:0);uploaded+=f.uploadBytes;
      assert.ok(f.submitMs>=0&&f.completionMs>=f.submitMs);
      assert.ok(f.heartbeat.waitMs>=0&&f.heartbeat.maximumGapMs<=f.heartbeat.waitMs);
    }
  }
  assert.equal(uploaded,201621504);
  assert.equal(Buffer.from(files['tool.mjs']).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../tools/character-upload-queue-gpu.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
