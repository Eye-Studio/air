import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {attributeSolarHistoryCost} from '../tools/helpers/solar-history-cost-attribution.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('managed source-projected RHI reuses with advancing actual clock and tick',()=>{
 const archive=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-clock-cost-rhi-20261114/gpu.zip',import.meta.url)));
 const bytes=name=>Buffer.from(archive[name]),json=name=>JSON.parse(bytes(name));
 const owner=json('owner.json'),report=json('managed-cost-rhi.json'),contract=json('solar-history-contract.json');
 assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
 assert.equal(report.normalClock,true);assert.equal(contract.normalClock,true);assert.equal(contract.frozenStochasticTick,null);
 assert.deepEqual(report.uniformProjection,contract.uniformProjection);
 assert.equal(report.defaultActivated,false);assert.equal(report.performanceAccepted,false);
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 const rows=report.cohorts.flatMap(c=>c.uniforms);assert.equal(rows.length,144);
 const first=rows[0].words,changed=first.map((v,i)=>rows.some(u=>u.words[i]!==v)?i:-1).filter(i=>i>=0);
 assert.deepEqual(changed,[3,123]);
 for(const word of changed){assert.ok(!report.uniformProjection.words.includes(word));
  for(let i=1;i<rows.length;i++)assert.ok(rows[i].words[word]>rows[i-1].words[word]);}
 const projection=u=>report.uniformProjection.words.map(i=>u.words[i]);
 for(const row of rows)assert.deepEqual(projection(row),projection(rows[0]));
 const baseline=bytes(report.cohorts[0].image.name+'.hdr.bin'),display=bytes(report.cohorts[0].image.name+'.rgba');
 for(const c of report.cohorts){
  assert.equal(c.tokens.length,c.role==='candidate'?24:0);assert.ok(c.tokens.every(t=>t.reuse&&!t.reset));
  assert.equal(c.cpu.length,24);const candidate=bytes(c.image.name+'.hdr.bin');
  const analysis=analyzeHdrPair({width:c.hdr.width,height:c.hdr.height,bytesPerRow:c.hdr.bytesPerRow,baseline,candidate});
  assert.deepEqual(analysis,report.analyses[c.index].analysis);assert.equal(analysis.status,'PASS');
  assert.ok(candidate.equals(baseline));assert.ok(bytes(c.image.name+'.rgba').equals(display));
 }
 const costs=attributeSolarHistoryCost(report);assert.equal(costs.canonicalMs,8.060928);assert.equal(costs.candidateMs,6.619136);
});
