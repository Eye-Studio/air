import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createReliefGeographicBoxProducer} from '../engine/world/relief-geographic-boxes.mjs';
import {buildAdaptiveSolarReliefBoxes} from '../engine/world/adaptive-solar-relief-boxes.mjs';
import {buildSolarBoxUpperGrid,solarProjectionAxes} from '../engine/world/solar-box-upper-grid.mjs';
import {packSolarUpperGrid} from '../engine/world/solar-upper-grid-packet.mjs';

test('actual retained-v4 GPU grid matches packed source and all 750 recorded decisions',()=>{
  const unzip=path=>unzipSync(readFileSync(new URL(path,import.meta.url)));
  const files=unzip('../docs/evidence/solar-upper-real-query-20261113/gpu.zip');
  const json=name=>JSON.parse(Buffer.from(files[name]));assert.equal(json('owner.json').passed,true);
  const fixture=json('fixture.json'),report=json('result.json');assert.equal(fixture.mode,'retained-v4-adaptive');
  const cpu=unzip('../docs/evidence/solar-upper-grid-tightness-20261113/cpu.zip');
  const capture=JSON.parse(Buffer.from(cpu['result.json']));
  const field=unzip('../docs/evidence/solar-history-observed-view-20261113/gpu.zip')['global-relief.bin'];
  assert.equal(createHash('sha256').update(field).digest('hex'),fixture.field.sha256);
  const producer=createReliefGeographicBoxProducer(new Float32Array(Uint8Array.from(field).buffer),{
    ...capture.geometry,projectionAxes:solarProjectionAxes(capture.sunDirection)});
  const boxes=buildAdaptiveSolarReliefBoxes(producer,{...capture.domain,receiverBounds:capture.receiverBounds}).boxes;
  const grid=buildSolarBoxUpperGrid({...capture.gridOptions,boxes}),packet=packSolarUpperGrid(grid.snapshot());
  assert.deepEqual(Buffer.from(packet.frame.buffer),Buffer.from(files['frame.bin']));
  assert.deepEqual(Buffer.from(packet.cells.buffer),Buffer.from(files['cells.bin']));
  assert.equal(fixture.receivers.length,150);assert.equal(report.expected.filter(Boolean).length,100);
  const cases=Buffer.from(files['cases.bin']);assert.equal(cases.length,2400);
  for(let i=0;i<150;i++){
    const p=[0,1,2].map(k=>cases.readFloatLE(i*16+k*4));
    assert.deepEqual(p,fixture.receivers[i].position.map(Math.fround));
    assert.equal(report.expected[i],grid.query(p).status==='clear-for-supplied-boxes');
  }
  assert.equal(report.records.length,5);
  for(const row of report.records){
    const raw=Buffer.from(files[row.name+'.bin']);assert.equal(raw.length,604);assert.equal(raw.readUInt32LE(600),0xdeadbeef);
    const values=Array.from({length:150},(_,i)=>raw.readUInt32LE(i*4));assert.deepEqual(values,row.values);
    assert.deepEqual(values,row.name==='valid'?report.expected.map(Number):Array(150).fill(0));
  }
  assert.deepEqual(report.errors,[]);assert.equal(report.sourceCoverageCertified,false);assert.equal(report.gpuCertified,false);
});
