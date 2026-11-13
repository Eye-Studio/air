import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildSolarUpperCanonicalProbe} from '../tools/helpers/solar-upper-canonical-probe.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildParentZeroLongitudeSource} from '../shaders/webgpu/parent-zero-longitude-source.mjs';
const archive=(n,file='gpu.zip')=>unzipSync(readFileSync(new URL('../docs/evidence/'+n+'/'+file,import.meta.url)));
test('finite-angle source roots preserve recorded baseline and all positive-hit controls',async()=>{
 const a=archive('solar-finite-roots-20261114'),baseline=archive('solar-exact-frame-20261113'),original=archive('solar-ablation-observed-20261113');
 const model=JSON.parse(Buffer.from(archive('solar-finite-angle-tight-20261114','cpu.zip')['result.json']))['finite-angle-tight-polynomial'];
 const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
 const source=buildParentZeroLongitudeSource(buildPointZeroAngleSource(Buffer.from(original['ablation-canonical.wgsl']).toString(),s.functionRange),s);
 assert.equal(Buffer.from(a['probe.wgsl']).toString(),buildSolarUpperCanonicalProbe(source,s,{count:175,witness:true}));
 assert.deepEqual(a['uniforms.bin'],baseline['uniforms.bin']);assert.deepEqual(a['queries-input.bin'],baseline['queries-input.bin']);
 const report=JSON.parse(Buffer.from(a['result.json']));assert.deepEqual(report.errors,[]);assert.equal(report.controlsPassed,true);
 let positives=0,hits=0;
 for(const name of ['enabled','disabled-field']){
  const raw=Buffer.from(a[name+'-output.bin']),old=Buffer.from(baseline[name+'-output.bin']);
  assert.deepEqual(raw,old,'All raw roots, diagnostics, positions and tail must remain bit exact');
  for(let i=0;i<175;i++)if(name==='enabled'){
   const hit=raw.readFloatLE(i*64+20);
   if(hit>0)hits++;
   if(model.rows[i].positive){positives++;assert.ok(hit<0);}
  }
 }
 assert.equal(positives,125);assert.equal(hits,25);
 assert.equal(report.candidateComparison.hitClassificationChanges,0);assert.equal(report.candidateComparison.rawRootChanges,0);
 assert.equal(report.sourceCoverageCertified,false);assert.equal(report.gpuCertified,false);
 assert.equal(JSON.parse(Buffer.from(a['owner.json'])).passed,true);
});
