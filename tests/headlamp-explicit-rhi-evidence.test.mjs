import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {specializeHeadlampShadow} from '../shaders/webgpu/headlamp-shadow-specialization.mjs';

test('actual RHI headlamp source variant matches derivation and historical raw HDR',async()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/headlamp-explicit-rhi-20261113/gpu.zip',import.meta.url)));
  const json=n=>JSON.parse(Buffer.from(files[n]));
  assert.equal(json('owner.json').passed,true);
  const report=json('headlamp-source-variant.json');assert.equal(report.defaultActivated,false);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);assert.equal(report.rows.length,2);
  const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
  for(const row of report.rows){
    const original=Buffer.from(files[`headlamp-${row.entry}-canonical.wgsl`]).toString();
    const variant=Buffer.from(files[`headlamp-${row.entry}-analytic.wgsl`]).toString();
    assert.equal(original.length,row.canonicalBytes);assert.equal(variant.length,row.variantBytes);
    assert.equal(s.selectStageModuleSource(specializeHeadlampShadow(original,s,{mode:'analytic'}),row.entry),variant);
    assert.equal(row.mode,'analytic');
  }
  const refs=json('raw-references.json');assert.equal(refs.references.length,15);
  const old=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-observed-view-20261113/gpu.zip',import.meta.url)));
  for(const ref of refs.references){
    assert.equal(old[ref.name].length,ref.bytes);
    assert.equal(createHash('sha256').update(old[ref.name]).digest('hex'),ref.sha256);
  }
  const pair=json('solar-history-pair.json');assert.equal(pair.staticQualityPassed,true);assert.equal(pair.movingQualityPassed,true);
  const log=Buffer.from(files['stdout.log']).toString();
  assert.match(log,/ready directLighting \(94400 ms\)/);assert.match(log,/ready specularLighting \(96444 ms\)/);
});
