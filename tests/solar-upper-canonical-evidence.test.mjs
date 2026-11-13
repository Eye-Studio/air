import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildSolarUpperCanonicalProbe} from '../tools/helpers/solar-upper-canonical-probe.mjs';

test('actual v4 canonical rays reject no grid clearance and include positive source controls',async()=>{
  const load=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name,import.meta.url)));
  const files=load('solar-upper-canonical-controls-20261113/gpu.zip'),json=n=>JSON.parse(Buffer.from(files[n]));
  assert.equal(json('owner.json').passed,true);const report=json('result.json');
  assert.equal(report.baseCount,150);assert.equal(report.controlsPassed,true);assert.deepEqual(report.errors,[]);
  const old=load('solar-ablation-observed-20261113/gpu.zip');
  const h=await loadRayTransport('direct');
  assert.equal(Buffer.from(files['probe.wgsl']).toString(),buildSolarUpperCanonicalProbe(
    Buffer.from(old['ablation-canonical.wgsl']).toString(),h.window.EngineWgslModuleSelector,{count:175}));
  const observed=load('solar-history-observed-view-20261113/gpu.zip');
  const words=Uint32Array.from(JSON.parse(Buffer.from(observed['observed-view-repacked.json'])).repacked.words);
  assert.deepEqual(Buffer.from(files['uniforms.bin']),Buffer.from(words.buffer));
  const input=Buffer.from(files['queries-input.bin']);assert.equal(input.length,176*32);
  assert.equal(report.scenarios.length,2);
  for(const scenario of report.scenarios){
    assert.deepEqual(scenario.failures,[]);assert.equal(scenario.rows.length,175);
    const raw=Buffer.from(files[scenario.name+'-output.bin']);assert.equal(raw.length,input.length);
    for(const row of scenario.rows){
      const offset=row.index*32;assert.deepEqual(raw.subarray(offset,offset+16),input.subarray(offset,offset+16));
      assert.equal(raw.readUInt32LE(offset+16),row.clear);assert.equal(raw.readFloatLE(offset+20),row.hit);
      assert.equal(raw.readUInt32LE(offset+24),row.index);assert.equal(raw.readUInt32LE(offset+28),0x534f4c52);
      assert.ok(Number.isFinite(row.hit));if(row.clear)assert.ok(row.hit<0);
    }
    assert.deepEqual(raw.subarray(175*32),input.subarray(175*32));
  }
  const enabled=report.scenarios[0],disabled=report.scenarios[1];
  assert.equal(enabled.name,'enabled');assert.equal(disabled.name,'disabled-field');
  assert.equal(enabled.rows.filter(r=>r.clear===1).length,100);
  assert.ok(enabled.rows.slice(150).every(r=>r.hit>0&&r.clear===0));
  assert.ok(disabled.rows.every(r=>r.hit<0));
  assert.deepEqual(enabled.rows.map(r=>r.clear),disabled.rows.map(r=>r.clear));
  assert.equal(report.sourceCoverageCertified,false);assert.equal(report.gpuCertified,false);
});
