import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('GPU storage cycle converges and rejects duplicate, corrupt and overflow inputs',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/atmosphere-solar-cycle-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json'])),protocol=JSON.parse(Buffer.from(files['protocol.json']));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.deepEqual(report.failures,[]);
  assert.equal(report.records.length,54);assert.equal(protocol.relativeMeanGate,64*2**-23);
  const states=new Map();
  for(const record of report.records){
    const raw=Buffer.from(files[record.name+'.bin']);assert.equal(raw.length,176);
    const f=(row,k)=>raw.readFloatLE(row*16+k*4),u=(row,k)=>raw.readUInt32LE(row*16+k*4);
    assert.equal(u(3,0),record.expectedMask);assert.equal(u(3,1),Number(record.accepted));
    assert.equal(u(3,2),Number(record.complete));assert.equal(u(3,3),record.expectedQueries);
    assert.equal(u(5,3),0x53435943);
    const count=record.expectedMask.toString(2).replaceAll('0','').length;
    for(let k=0;k<3;k++){
      assert.ok(Number.isFinite(f(0,k))&&f(0,k)>=0);
      const expectedMean=count?Math.fround(f(2,k)/count):0;
      // GPU division may use a rounded reciprocal rather than CPU division.
      assert.ok(Math.abs(f(0,k)-expectedMean)<=Math.max(Math.abs(expectedMean)*2**-22,2**-149),record.name);
      assert.equal(raw.readUInt32LE(160+k*4),u(2,k));
      if(record.complete)assert.ok(Math.abs(f(0,k)-f(6,k))<=Math.abs(f(6,k))*protocol.relativeMeanGate);
      if(record.phase<12&&!record.override)assert.equal(u(1,k),u(7,k));
    }
    assert.equal(raw.readUInt32LE(172),record.expectedMask);
    for(let i=128;i<160;i+=4)assert.equal(raw.readUInt32LE(i),0xdeadbeef);
    const match=/^(lit|mixed|blocked)-(\d+)$/.exec(record.name);
    if(match){
      const previous=states.get(match[1])??[0,0,0];
      const next=previous.map((v,k)=>Math.fround(v+f(4,k)));
      for(let k=0;k<3;k++)assert.equal(f(2,k),next[k]);
      states.set(match[1],next);
    }
    if(['nan-previous','negative-previous','mask-previous','overflow'].includes(record.name)){
      assert.equal(record.expectedMask,0);for(let k=0;k<3;k++){assert.equal(f(0,k),0);assert.equal(f(2,k),0);}
    }
    if(record.name.endsWith('-reset')||record.name==='reset-corrupt')for(let k=0;k<3;k++)assert.equal(f(0,k),f(4,k));
  }
  for(const name of ['lit','mixed','blocked']){
    const state=suffix=>Buffer.from(files[name+'-'+suffix+'.bin']).subarray(160,176);
    assert.deepEqual(state('duplicate'),state('11'));
    assert.deepEqual(state('invalid'),state('11'));
  }
  const path='shaders/webgpu/atmosphere-solar-cycle.mjs';
  assert.equal(Buffer.from(files['source-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
