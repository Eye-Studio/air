import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('full Rocket owned ray-plane route completes and retains inspected frame/source',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/rocket-owned-ray-plane-20261113/gpu.zip',import.meta.url)));
  const json=n=>JSON.parse(Buffer.from(files[n]));
  assert.equal(json('owner.json').passed,true);
  assert.equal(json('owner.json').deadlineExpired,false);
  const report=json('probe/report.json');
  assert.equal(report.passed,true);assert.equal(report.gpu.calls,28);
  for(const image of report.images)assert.equal(createHash('sha256').update(files['probe/'+image.name+'.rgba']).digest('hex'),image.sha256);
  for(const path of ['rhi/webgpu.js','rhi/rigid-pro-pass.mjs','rhi/rigid-primary-pass.mjs',
    'shaders/webgpu/rigid-primary.mjs','shaders/webgpu/primary-ray-plane-depth.mjs']){
    assert.equal(Buffer.from(files['executed-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
  }
  assert.equal(json('probe/terrain-primary.json').triangles,131072);
});
