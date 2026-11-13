import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildSolarHistoryFixture} from '../tools/helpers/atmosphere-solar-history-fixture.mjs';
import {withAtmosphereSolarHistory} from '../shaders/webgpu/atmosphere-solar-history.mjs';
test('uploaded content mutation resets GPU history while unchanged cycles reuse',async()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/solar-content-mutation-20261114/gpu.zip',import.meta.url)));
 const report=JSON.parse(Buffer.from(a['report.json']));assert.equal(report.contentMutation,true);assert.deepEqual(report.errors,[]);
 const fixture=await buildSolarHistoryFixture(),anchor='return Hit(qaPhysical.rayDistance.w,';
 assert.equal(fixture.source.split(anchor).length,2);
 const source=fixture.source.replace(anchor,'return Hit(qaHistorySphere[0].z,')+'\n@group(0) @binding(2) var<storage,read> qaHistorySphere:array<vec4f>;\n';
 assert.equal(Buffer.from(a['canonical.wgsl']).toString(),fixture.selector.selectStageModuleSource(source,'atmosphereMain'));
 assert.equal(Buffer.from(a['candidate.wgsl']).toString(),fixture.selector.selectStageModuleSource(withAtmosphereSolarHistory(source,fixture.selector,{packed:true}),'atmosphereMain'));
 assert.equal(report.records.length,28);let priorGeneration=0,ownerId=null;
 for(let step=0;step<28;step++){
  const row=report.records[step],raw=Buffer.from(a[step+'.bin']),key=Buffer.from(a[step+'-key.bin']);
  assert.equal(raw.length,1536);assert.equal(key.length,113);assert.equal(key.readUInt32LE(0),25);assert.equal(key.readUInt32LE(4),80);
  assert.equal(key.readUInt32LE(8),0x53434e31);assert.equal(key.readUInt32LE(12),1);assert.equal(key[32],1);
  ownerId??=key.readDoubleLE(16);assert.equal(key.readDoubleLE(16),ownerId);assert.ok(ownerId>0);
  assert.equal(key.readDoubleLE(24),row.contentGeneration);assert.deepEqual(key.subarray(33),Buffer.from(a['input.bin']));
  const reset=[0,13,26].includes(step);assert.equal(row.reset,reset);assert.equal(row.reuse,[12,25].includes(step));
  assert.equal(row.depth,fixture.inputs[11]*(step>=13&&step<26?2:1));
  if(reset)assert.ok(row.contentGeneration>priorGeneration);else assert.equal(row.contentGeneration,priorGeneration);
  priorGeneration=row.contentGeneration;let maximum=0;
  for(let y=0;y<3;y++)for(let x=0;x<2;x++)for(let c=0;c<4;c++){
   const offset=y*256+x*8+c*2,v=raw.readUInt16LE(offset),reference=raw.readUInt16LE(768+offset);
   assert.ok(v<0x7c00&&reference<0x7c00);maximum=Math.max(maximum,Math.abs(v-reference));
  }
  assert.equal(maximum,row.maxHalfSteps);assert.ok(maximum<=1);if(reset)assert.equal(maximum,0);
 }
 assert.notDeepEqual(Buffer.from(a['12.bin']).subarray(0,768),Buffer.from(a['25.bin']).subarray(0,768));
 assert.equal(JSON.parse(Buffer.from(a['owner.json'])).passed,true);
});
