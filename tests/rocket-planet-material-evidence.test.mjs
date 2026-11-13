import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

test('actual planetary material full frame retains current producer source and limited acceptance', () => {
  const files=unzipSync(readFileSync(new URL('../docs/evidence/rocket-planet-material-20261113/gpu.zip',import.meta.url)));
  const read=n=>{assert.ok(files[n],n);return Buffer.from(files[n]);},json=n=>JSON.parse(read(n));
  const owner=json('owner.json'),q=json('qualification.json');
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(q.executionPassed,true);
  assert.equal(q.materialBoundaryCorrected,true);assert.equal(q.visualAccepted,false);assert.equal(q.performanceAccepted,false);
  assert.equal(json('probe/report.json').gpu.calls,28);
  for(const path of ['shaders/webgpu/rigid-primary.mjs','rhi/rigid-primary-pass.mjs','rhi/rigid-pro-pass.mjs',
    'engine/render/raster-primary-material.mjs','engine/render/terrain-primary-layer.mjs'])
    assert.equal(read('executed-'+path.replaceAll('/','__')).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
