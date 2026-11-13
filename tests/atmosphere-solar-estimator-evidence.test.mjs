import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('actual quadrature stratum GPU results preserve extinction and mean with one query',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/atmosphere-solar-estimator-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json'])),protocol=JSON.parse(Buffer.from(files['protocol.json']));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.deepEqual(report.failures,[]);
  assert.equal(report.cases.length,7);assert.equal(protocol.relativeScatterGate,64*2**-23);
  for(const c of report.cases){
    const raw=Buffer.from(files[c.name+'-result.bin']);assert.equal(raw.length,704);
    const f=(row,k)=>raw.readFloatLE(row*16+k*4),u=(row,k)=>raw.readUInt32LE(row*16+k*4);
    assert.equal(u(2,0),c.queryExpected?12:0);
    for(let phase=0;phase<13;phase++){
      assert.equal(u(5+phase*3,0),phase<12&&c.queryExpected?1:0);
      assert.equal(u(5+phase*3,1),Number(phase<12));assert.equal(u(5+phase*3,2),phase);
      assert.equal(u(5+phase*3,3),0x534f4c52);
      for(let k=0;k<3;k++){
        if(phase<12){
          assert.equal(u(4+phase*3,k),u(1,k));
          assert.ok(Number.isFinite(f(3+phase*3,k))&&f(3+phase*3,k)>=0);
          assert.ok(Number.isFinite(f(4+phase*3,k))&&f(4+phase*3,k)>=0&&f(4+phase*3,k)<=1);
          if(!c.queryExpected||(c.mask&(1<<phase))!==0)assert.equal(f(3+phase*3,k),0);
        }
        else{assert.equal(f(3+phase*3,k),0);assert.equal(f(4+phase*3,k),1);}
      }
    }
    for(let k=0;k<3;k++){
      const reference=f(0,k),mean=Array.from({length:12},(_,p)=>f(3+p*3,k)).reduce((s,v)=>s+v,0)/12;
      assert.ok(Number.isFinite(mean)&&mean>=0);
      assert.ok(Math.abs(mean-reference)<=Math.abs(reference)*protocol.relativeScatterGate);
      assert.deepEqual({reference,mean},c.scatter[k]);
    }
    for(let i=672;i<704;i+=4)assert.equal(raw.readUInt32LE(i),0xdeadbeef);
  }
  const result=name=>Buffer.from(files[name+'-result.bin']);
  for(let k=0;k<3;k++){
    const value=name=>result(name).readFloatLE(k*4);
    assert.ok(value('lit')>value('alternating')&&value('alternating')>value('single-lit')&&value('single-lit')>0);
    for(const name of ['blocked','sunless','disabled'])assert.equal(value(name),0);
    assert.equal(result('disabled').readFloatLE(16+k*4),1);
    assert.ok(result('dense').readFloatLE(16+k*4)<result('lit').readFloatLE(16+k*4));
  }
  const path='shaders/webgpu/atmosphere-solar-estimator.mjs';
  assert.equal(Buffer.from(files['source-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
