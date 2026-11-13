import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('runtime uniform GPU transport passes unchanged strict transmission and fallback gates',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/atmosphere-shadow-map-runtime-20261113/gpu.zip',import.meta.url)));
  const r=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(r.mode,'runtime');assert.equal(r.passed,true);assert.equal(r.executionPassed,true);
  assert.deepEqual(r.failures,[]);assert.deepEqual(r.errors,[]);assert.equal(r.records.length,6);
  for(const record of r.records){
    const b=Buffer.from(files[record.name+'.bin']);
    assert.equal(files[record.name+'-physicalUniform.bin'].length,80);
    for(let k=0;k<3;k++){
      assert.equal(b.readUInt32LE(16+k*4),b.readUInt32LE(48+k*4));
      assert.equal(b.readUInt32LE(16+k*4),b.readUInt32LE(80+k*4));
      if(record.expected.fallbackEqual)assert.equal(b.readUInt32LE(32+k*4),b.readUInt32LE(64+k*4));
      if(record.expected.mappedScatterToReferenceRatio!==null)
        assert.equal(b.readFloatLE(64+k*4),b.readFloatLE(k*4)*record.expected.mappedScatterToReferenceRatio);
    }
    for(let i=128;i<160;i+=4)assert.equal(b.readUInt32LE(i),0xdecafbad);
  }
  for(const path of ['shaders/webgpu/atmosphere-shadow-map.mjs','shaders/webgpu/static-sun-shadow.mjs'])
    assert.equal(Buffer.from(files['source-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
