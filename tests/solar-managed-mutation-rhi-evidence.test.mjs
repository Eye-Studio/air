import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('full-RHI sphere-content mutations reset history and retain canonical HDR',()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-mutation-rhi-20261114/gpu.zip',import.meta.url)));
 const bytes=name=>Buffer.from(a[name]),json=name=>JSON.parse(bytes(name));
 const owner=json('owner.json'),report=json('managed-primary-mutation.json');
 assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
 assert.equal(report.passed,true);assert.equal(report.defaultActivated,false);
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 assert.equal(report.cohorts.length,3);assert.equal(report.comparisons.length,6);
 let referenceKey;
 for(let cohort=0;cohort<3;cohort++){
  const row=report.cohorts[cohort];assert.equal(row.geometry.distance,[20,40,20][cohort]);
  assert.equal(row.tokens.length,14);
  for(let phase=0;phase<14;phase++){
   assert.deepEqual(row.tokens[phase],{phase:Math.min(phase,11),reset:phase===0,reuse:phase>=12});
   const key=bytes(`mutation-${cohort}-${phase}.key.bin`);assert.equal(key.length,554);
   assert.equal(key.readUInt32LE(0),50);assert.equal(key.readUInt32LE(4),496);
   assert.equal(key.readUInt32LE(8),0x53434e32);assert.equal(key.readDoubleLE(24),5+cohort);
   key.fill(0,24,32);referenceKey??=key;assert.ok(key.equals(referenceKey),'Only tracked generation changes');
  }
 }
 for(const c of report.comparisons){
  const candidate=bytes(c.name+'-candidate.hdr.bin'),baseline=bytes(c.name+'-canonical.hdr.bin');
  const analysis=analyzeHdrPair({width:c.hdr.width,height:c.hdr.height,bytesPerRow:c.hdr.bytesPerRow,baseline,candidate});
  assert.deepEqual(analysis,c.analysis);assert.equal(analysis.status,'PASS');
  if(c.phase===0)assert.ok(candidate.equals(baseline));
  assert.ok(bytes(c.name+'-candidate.rgba').equals(bytes(c.name+'-canonical.rgba')));
 }
 const initial=bytes('mutation-0-13-candidate.hdr.bin');
 assert.ok(!initial.equals(bytes('mutation-1-13-candidate.hdr.bin')));
 assert.ok(initial.equals(bytes('mutation-2-13-candidate.hdr.bin')));
 assert.match(bytes('source-tools__rocket-rhi-frame-gpu.mjs').toString(),/await rhi.prepareUpscalePresentation\(\)/);
});
