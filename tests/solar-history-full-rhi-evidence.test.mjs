import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {solarHistoryHistoricalBridgePins as bridgePins} from './helpers/solar-history-historical-source-pins.mjs';

test('frozen full Rocket RHI converges with exact final image and eight-buffer layout',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-full-rhi-20261113/gpu.zip',import.meta.url)));
  const json=name=>JSON.parse(Buffer.from(files[name]));
  const receipt=json('solar-history-rhi.json'),report=json('report.json'),owner=json('owner.json');
  assert.equal(owner.passed,true);assert.equal(report.passed,true);assert.equal(receipt.exact,true);
  assert.deepEqual(receipt.errors,[]);assert.deepEqual(receipt.diagnostics,[]);
  assert.equal(receipt.differences,0);assert.equal(receipt.maximum,0);
  for(let phase=0;phase<12;phase++)assert.deepEqual(receipt.tokens[phase],{phase,reset:phase===0,reuse:false});
  assert.ok(receipt.tokens.slice(12).length>=28);
  for(const token of receipt.tokens.slice(12))assert.deepEqual(token,{phase:11,reset:false,reuse:true});
  assert.equal(files['rigid-on.rgba'].length,1024*640*4);
  assert.deepEqual(files['rigid-on.rgba'],files['solar-history-reference.rgba']);
  assert.notDeepEqual(files['rigid-on.rgba'],files['rigid-off.rgba']);
  const timings=json('timings.json').gpu.slice(12,40).map(x=>x.gpuFrameMs).sort((a,b)=>a-b);
  // The captured tool uses nearest-rank quantiles, not midpoint interpolation.
  assert.equal(timings.length,28);assert.equal(report.gpu.medianMs,timings[13]);
  assert.equal(report.gpu.p95Ms,timings[26]);
  const failed=json('rejected-layout/owner.json'),limit=json('rejected-layout/layout-limit.json');
  assert.equal(failed.passed,false);assert.equal(limit.scene+limit.history,9);
  assert.equal(limit.maxStorageBuffersPerShaderStage,8);assert.match(limit.error,/storage buffers \(9\)/);
  const provenance=json('source-provenance.json');
  for(const path of ['env/browser/modules.mjs','rhi/atmosphere-solar-history-dispatch.mjs','rhi/atmosphere-solar-history-pass.mjs',
    'rhi/solar-cycle-history.mjs','rhi/webgpu-frame-targets.js','rhi/webgpu-pro-pipelines.js','rhi/webgpu.js','shaders/webgpu/atmosphere-solar-history.mjs']) {
    const bytes=files['source-'+path.replaceAll('/','__')];
    assert.equal(createHash('sha256').update(bytes).digest('hex'),provenance.files.find(f=>f.relativePath===path).sha256,path);
    if(bridgePins[path])assert.equal(createHash('sha256').update(bytes).digest('hex'),bridgePins[path]);
    else if(path==='shaders/webgpu/atmosphere-solar-history.mjs') {
      // Historical pre-canonical-warmup capture; moving quality was not accepted.
      assert.equal(createHash('sha256').update(bytes).digest('hex'),'14717ec4e07da7483ffd97401bb97a9855f0b8ec5b91914d39ce6d5ebec8303f');
    } else assert.equal(Buffer.from(bytes).toString().replaceAll('\r\n','\n'),readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'),path);
  }
});
