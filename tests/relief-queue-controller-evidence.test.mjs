import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {reliefQueueControllerWgsl} from '../shaders/webgpu/relief-queue-controller.mjs';
const bytes=readFileSync(new URL('../docs/evidence/relief-queue-controller-20261112.json.gz',import.meta.url));
const {files}=JSON.parse(gunzipSync(bytes)),read=n=>Buffer.from(files[n],'base64');
test('actual controller pipeline and all six GPU control cases retain pinned evidence',()=>{
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'d26c7c05d4a1cc1ad95ff86b0bc9ddec954e95d3a3e2c628ecdf059747bf33dc');
  assert.equal(read('shader.wgsl').toString(),reliefQueueControllerWgsl);
  const report=JSON.parse(read('report.json'));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,count,fault] of [['normal',2,0],['capacity',1,0],['epoch',0,1],['incomplete',0,0],['budget',0,0],['overcount',0,1]]){
    const b=read(name+'.bin'),at=name==='capacity'?96:192;assert.equal(b.length,at+64);
    assert.equal(b.readUInt32LE(at),count);assert.equal(b.readUInt32LE(at+8),fault);
    assert.equal(b.readUInt32LE(at+16),Math.ceil(count/64));
    if(name!=='normal')assert.equal(b.readUInt32LE(at+32+16+8),1);
  }
  const normal=read('normal.bin');assert.equal(normal.readFloatLE(36),4);assert.equal(normal.readFloatLE(128),4);
  assert.equal(normal.readUInt32LE(192+32+4),1);assert.equal(normal.readUInt32LE(192+32+16),3);
});
