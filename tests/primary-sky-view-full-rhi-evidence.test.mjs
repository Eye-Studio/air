import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('actual RHI renders real rocket with opted-in sky owner and preserves scoped evidence',async()=>{
  const zip=await readFile(new URL('../docs/evidence/primary-sky-view-full-rhi-20261116.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zip),'bf122e962a5db7e66f263cef3373f675e713febd60975725c9a2e9d0d0993448');
  const files=unzipSync(zip),root='primary-sky-view-full-rhi-20261116-v2/';
  const b=p=>Buffer.from(files[root+p]),json=p=>JSON.parse(b(p));
  assert.equal(json('owner.json').passed,true);
  const settings=json('probe/input-settings.json');assert.equal(settings.primarySkyViewState,true);
  const report=json('probe/report.json'),witness=json('probe/witness.json');
  assert.equal(report.passed,true);assert.deepEqual(witness.errors,[]);assert.deepEqual(witness.diagnostics,[]);
  const on=b('probe/rigid-on.rgba'),off=b('probe/rigid-off.rgba');assert.equal(on.length,1024*640*4);
  let changed=0,energy=0;
  for(let i=0;i<on.length;i+=4){
    assert.equal(on[i+3],255);energy+=on[i]+on[i+1]+on[i+2];
    if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])changed++;
  }
  assert.equal(changed,6358);assert.equal(report.changed,changed);assert.equal(report.energy,energy);
  for(const image of report.images)assert.equal(sha(b('probe/'+image.name+'.rgba')),image.sha256);
  const timing=json('probe/timings.json'),samples=timing.gpu.slice(12,40).map(x=>x.gpuFrameMs);
  assert.equal(samples.length,28);const sorted=[...samples].sort((a,b)=>a-b);
  assert.equal(report.gpu.medianMs,sorted[Math.ceil(samples.length*.5)-1]);
  assert.equal(report.gpu.p95Ms,sorted[Math.ceil(samples.length*.95)-1]);
  assert.ok(timing.gpu.every(x=>Object.hasOwn(x.gpuPassMs,'Primary sky view prepare 0')));
  const provenance=json('probe/source-provenance.json');
  for(const path of ['rhi/webgpu.js','rhi/webgpu-pro-pipelines.js','rhi/primary-sky-view-owner.mjs',
    'shaders/webgpu/primary-sky-view-split.mjs','env/browser/modules.mjs']){
    const source=b('probe/source-sky-view-rhi/'+path.replaceAll('/','__'));
    assert.equal(sha(source),provenance.files.find(x=>x.relativePath===path)?.sha256);
  }
  const stdout=b('stdout.log').toString();
  assert.match(stdout,/ready primarySkyViewPrepare/);assert.match(stdout,/ready directPrepare/);
  assert.match(report.scope,/no browser RAF\/UI\/streaming\/ordinary-FPS/);
  assert.match(Buffer.from(files['primary-sky-view-full-rhi-20261116/stderr.log']).toString(),/DEPTH_ZERO_SELF_SIGNED_CERT/);
});
