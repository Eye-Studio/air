import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('owned atmosphere pass converges against actual canonical compositor output',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/atmosphere-solar-history-pass-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.records.length,14);assert.equal(report.halfStepGate,1);
  let witnessedPartialDifference=false;
  for(const record of report.records) {
    const raw=Buffer.from(files[record.step+'.bin']);assert.equal(raw.length,1536);
    assert.equal(record.reset,record.step===0||record.step===13);
    assert.equal(record.reuse,record.step===12);
    let maximum=0;
    for(let y=0;y<3;y++)for(let x=0;x<2;x++)for(let channel=0;channel<4;channel++) {
      const offset=y*256+x*8+channel*2,a=raw.readUInt16LE(offset),b=raw.readUInt16LE(768+offset);
      assert.ok(a<0x7c00&&b<0x7c00);maximum=Math.max(maximum,Math.abs(a-b));
      if(channel===3){assert.equal(a,0x3c00);assert.equal(b,0x3c00);}
    }
    assert.equal(maximum,record.maxHalfSteps);
    if(record.step<11&&maximum>0)witnessedPartialDifference=true;
    if(record.step>=11)assert.ok(maximum<=report.halfStepGate);
  }
  assert.equal(witnessedPartialDifference,true,'partial estimate must not silently bypass history');
  const lit=Buffer.from(files['12.bin']),sunless=Buffer.from(files['13.bin']);
  assert.notDeepEqual(lit.subarray(0,16),sunless.subarray(0,16),'Sun control affects actual output');
  for(const path of ['shaders/webgpu/atmosphere-solar-history.mjs','rhi/atmosphere-solar-history-pass.mjs','tools/atmosphere-solar-history-pass-gpu.mjs','tools/helpers/atmosphere-solar-history-fixture.mjs'])
    assert.equal(Buffer.from(files[path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
