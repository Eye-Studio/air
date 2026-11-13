import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {attributeSolarHistoryCost} from '../tools/helpers/solar-history-cost-attribution.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('SCN3 managed full-RHI cohorts retain balanced timings, fixed uniforms and exact HDR',()=>{
 const archive=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-cost-rhi-20261114/gpu.zip',import.meta.url)));
 const bytes=name=>Buffer.from(archive[name]),json=name=>JSON.parse(bytes(name));
 const owner=json('owner.json'),report=json('managed-cost-rhi.json');
 assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 assert.equal(report.defaultActivated,false);assert.equal(report.performanceAccepted,false);
 assert.match(report.baselineTracking,/not an untracked production baseline/);
 const analysis=attributeSolarHistoryCost(report);
 assert.equal(analysis.canonicalMs,8.454144);assert.equal(analysis.candidateMs,6.684672);
 const uniform=report.cohorts[0].uniforms[0],baseline=bytes(report.cohorts[0].image.name+'.hdr.bin');
 const image=bytes(report.cohorts[0].image.name+'.rgba');
 for(const c of report.cohorts){
  assert.equal(c.cpu.length,24);assert.equal(c.uniforms.length,24);
  assert.ok(c.cpu.every(r=>Number.isFinite(r.submitMs)&&r.submitMs>0&&Number.isFinite(r.fencedMs)&&r.fencedMs>0));
  for(const u of c.uniforms)assert.deepEqual(u,uniform);
  assert.equal(c.tokens.length,c.role==='candidate'?24:0);assert.ok(c.tokens.every(t=>t.reuse&&!t.reset));
  const candidate=bytes(c.image.name+'.hdr.bin');
  const hdr=analyzeHdrPair({width:c.hdr.width,height:c.hdr.height,bytesPerRow:c.hdr.bytesPerRow,baseline,candidate});
  assert.deepEqual(hdr,report.analyses[c.index].analysis);assert.equal(hdr.status,'PASS');
  assert.ok(candidate.equals(baseline));assert.ok(bytes(c.image.name+'.rgba').equals(image));
 }
});
