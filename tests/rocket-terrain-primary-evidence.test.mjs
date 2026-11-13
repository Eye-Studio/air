import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

test('actual planetary primary frame retains execution evidence without promoting failed image acceptance', () => {
  const files=unzipSync(readFileSync(new URL('../docs/evidence/rocket-terrain-primary-20261113/gpu.zip',import.meta.url)));
  const read=n=>{assert.ok(files[n],n);return Buffer.from(files[n]);},json=n=>JSON.parse(read(n));
  const owner=json('owner.json'),qualification=json('qualification.json'),terrain=json('probe/terrain-primary.json');
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(owner.passed,true);
  assert.equal(qualification.gpuExecutionPassed,true);assert.equal(qualification.visualAccepted,false);
  assert.equal(qualification.performanceAccepted,false);
  assert.equal(terrain.scalarRetained,true);assert.equal(terrain.vertices,66049);assert.equal(terrain.triangles,131072);
  assert.equal(terrain.colorURL,'assets/earth_bmng_august_16384.jpg');
  const report=json('probe/report.json');assert.equal(report.adapter.isFallbackAdapter,false);
  assert.equal(report.gpu.calls,28);assert.ok(report.gpu.medianMs>0);
  for(const name of ['rigid-on.png','rigid-off.png'])assert.ok(read('probe/'+name).length>10000);
  for(const path of ['engine/render/terrain-primary-layer.mjs','engine/terrain/planet-imagery-uv.mjs'])
    assert.equal(read('executed-'+path.replaceAll('/','__')).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
