import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {reliefSplitSources} from '../tools/relief-split-source.mjs';
import {checkReliefSplitSamples} from '../tools/relief-split-check.mjs';
import {decodeReliefSplitTimestamps} from '../tools/relief-split-profile.mjs';
test('tight split consumer retains every bounded scalar channel and four generated modules',()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/relief-tight-split-20261114/gpu.zip',import.meta.url)));
 const e=loadRocketEvidence(new URL('../docs/evidence/relief-portable-full-mix-20261112/',import.meta.url),[]);
 const parent=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
 const original=parent.blob(parent.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
 const reference=e.blob(e.archive.cases.field.files['probe/actual.bin']);
 const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
 const sources=reliefSplitSources(original,selector,{canonicalGraph:true,portableAngles:true,envelopeCover:true,tightSmoothstep:true});
 for(const [name,source]of Object.entries(sources))assert.equal(Buffer.from(a[name+'.wgsl']).toString(),source);
 const report=JSON.parse(Buffer.from(a['report.json']));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
 assert.equal(report.tightSmoothstep,true);assert.equal(report.resourcesDestroyed,11);
 for(let i=0;i<5;i++){
  const checked=checkReliefSplitSamples(Buffer.from(a['work-'+i+'.bin']),reference);
  assert.deepEqual(checked,{contexts:2461,bounded:1884,unknown:577,enclosed:75360});
  assert.deepEqual(report.samples[i].checked,checked);
  assert.deepEqual(report.samples[i].gpuMs,decodeReliefSplitTimestamps(Buffer.from(a['timestamps-'+i+'.bin'])));
 }
 const negative=Buffer.from(a['missing-camera.bin']);let incomplete=0;
 for(let o=0;o<negative.length;o+=96){
  assert.equal(negative.readUInt32LE(o+64),0,'Missing camera cannot publish a field');
  const state=[80,84,88,92].map(k=>negative.readUInt32LE(o+k));
  assert.ok(state[0]===4&&state[1]===23&&[0,3].includes(state[2])&&state[3]===0);
  if(state[2]===3)incomplete++;
  for(let k=0;k<8;k++)assert.deepEqual([negative.readFloatLE(o+k*8),negative.readFloatLE(o+k*8+4)],[1,-1]);
 }
 assert.equal(incomplete,1884);
 assert.equal(JSON.parse(Buffer.from(a['owner.json'])).passed,true);
});
