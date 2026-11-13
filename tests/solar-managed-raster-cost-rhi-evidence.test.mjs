import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {attributeSolarHistoryCost} from '../tools/helpers/solar-history-cost-attribution.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('actual late raster Rocket preserves managed-history image quality with normal clock',()=>{
 const archive=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-raster-cost-rhi-20261114/gpu.zip',import.meta.url)));
 const bytes=name=>Buffer.from(archive[name]),json=name=>JSON.parse(bytes(name));
 const owner=json('owner.json'),report=json('managed-cost-rhi.json'),contract=json('solar-history-contract.json');
 assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
 assert.equal(contract.excludedRasterRocket,false);assert.equal(report.normalClock,true);
 assert.equal(report.performanceAccepted,false);assert.equal(report.defaultActivated,false);
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 const baseline=bytes(report.cohorts[0].image.name+'.hdr.bin'),display=bytes(report.cohorts[0].image.name+'.rgba');
 const rows=report.cohorts.flatMap(c=>c.uniforms),first=rows[0].words;
 assert.equal(rows.length,144);
 assert.deepEqual(first.map((v,i)=>rows.some(u=>u.words[i]!==v)?i:-1).filter(i=>i>=0),[3,123]);
 for(const u of rows)for(const word of report.uniformProjection.words)assert.equal(u.words[word],first[word]);
 for(const c of report.cohorts){
  assert.equal(c.tokens.length,c.role==='candidate'?24:0);assert.ok(c.tokens.every(t=>t.reuse&&!t.reset));
  assert.ok(c.gpu.every(g=>Object.hasOwn(g.gpuPassMs,'rigid-pro-surface')));
  const candidate=bytes(c.image.name+'.hdr.bin');
  assert.deepEqual(analyzeHdrPair({width:c.hdr.width,height:c.hdr.height,bytesPerRow:c.hdr.bytesPerRow,baseline,candidate}),report.analyses[c.index].analysis);
  assert.ok(candidate.equals(baseline));assert.ok(bytes(c.image.name+'.rgba').equals(display));
 }
 const off=bytes('managed-raster-off.rgba');let changed=0;
 for(let i=0;i<display.length;i+=4)if(display[i]!==off[i]||display[i+1]!==off[i+1]||display[i+2]!==off[i+2])changed++;
 assert.equal(changed,report.rasterWitness.changedPixels);assert.equal(changed,6358);
 const cost=attributeSolarHistoryCost(report);assert.equal(cost.canonicalMs,8.126464);assert.equal(cost.candidateMs,6.88128);
});
