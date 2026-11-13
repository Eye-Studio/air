import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildSolarBoxUpperGrid} from '../engine/world/solar-box-upper-grid.mjs';
import {packSolarUpperGrid} from '../engine/world/solar-upper-grid-packet.mjs';

test('actual GPU interval queries preserve conservative UNKNOWN and corrupt-input rejection',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-upper-grid-query-20261113/gpu.zip',import.meta.url)));
  const json=n=>JSON.parse(Buffer.from(files[n]));assert.equal(json('owner.json').passed,true);
  const report=json('result.json');assert.deepEqual(report.errors,[]);
  assert.equal(report.sourceCoverageCertified,false);assert.equal(report.gpuCertified,false);
  const grid=buildSolarBoxUpperGrid({boxes:[{min:[-1,-1,-1],max:[1,1,1]}],sunDirection:[0,0,1],width:32,height:32,cellSize:1,minX:-16,minY:-16});
  const packet=packSolarUpperGrid(grid.snapshot());
  assert.deepEqual(Buffer.from(packet.frame.buffer),Buffer.from(files['frame.bin']));
  assert.deepEqual(Buffer.from(packet.cells.buffer),Buffer.from(files['cells.bin']));
  const cases=Buffer.from(files['cases.bin']),expected=[];
  for(let i=0;i<cases.length/16;i++){
    const p=[0,1,2].map(k=>cases.readFloatLE(i*16+k*4));
    expected.push(p.every(Number.isFinite)&&grid.query(p).status==='clear-for-supplied-boxes');
  }
  assert.deepEqual(report.expected,expected);assert.equal(report.records.length,5);
  for(const row of report.records){
    const raw=Buffer.from(files[row.name+'.bin']);assert.equal(raw.length,40);assert.equal(raw.readUInt32LE(36),0xdeadbeef);
    const values=Array.from({length:9},(_,i)=>raw.readUInt32LE(i*4));assert.deepEqual(values,row.values);
    for(let i=0;i<values.length;i++){assert.ok(values[i]===0||values[i]===1);assert.ok(!values[i]||(row.name==='valid'&&expected[i]));}
  }
  assert.equal(report.records[0].values[0],1);
  assert.equal(report.records[0].values[3],0,'One-ULP depth clearance must remain conservative UNKNOWN');
});
