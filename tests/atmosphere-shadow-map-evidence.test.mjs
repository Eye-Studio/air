import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('actual mapped atmosphere numeric failure stays rejected with raw transmission witnesses',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/atmosphere-shadow-map-numeric-20261113/gpu.zip',import.meta.url)));
  const r=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(r.executionPassed,true);assert.equal(r.passed,false);assert.deepEqual(r.errors,[]);
  assert.equal(r.records.length,6);assert.equal(r.failures.filter(f=>f.name.includes('mapped-transmission')).length,6);
  for(const record of r.records){
    const raw=Buffer.from(files[record.name+'.bin']);
    assert.notEqual(raw.readUInt32LE(16),raw.readUInt32LE(80));
    for(let i=128;i<160;i+=4)assert.equal(raw.readUInt32LE(i),0xdecafbad);
  }
  const lit=Buffer.from(files['known-lit.bin']),half=Buffer.from(files['known-half.bin']);
  for(let k=0;k<3;k++)assert.equal(half.readFloatLE(64+k*4),lit.readFloatLE(64+k*4)*.5);
  for(const path of ['shaders/webgpu/atmosphere-shadow-map.mjs','shaders/webgpu/static-sun-shadow.mjs'])
    assert.equal(Buffer.from(files['source-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
