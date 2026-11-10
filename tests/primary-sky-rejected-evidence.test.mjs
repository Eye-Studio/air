import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('rejected planetary guard specialization retains its actual slow pipeline and remaining atmosphere queries',()=>{
  const archive=readFileSync(new URL('../docs/evidence/primary-sky-planetary-rejected-20261110/qualification.zip',import.meta.url));
  assert.equal(archive.length,68790);
  assert.equal(createHash('sha256').update(archive).digest('hex'),'058f2214523711e4817d4972e37ef235a7b8cc8cda735c9f516e8ae0f21295f0');
  const files=unzipSync(archive),prefix='primary-sky-planetary-compile-20261110/';
  const code=Buffer.from(files[prefix+'executed.wgsl']),report=JSON.parse(Buffer.from(files[prefix+'report.json']));
  assert.equal(createHash('sha256').update(code).digest('hex'),report.sha256);
  assert.equal(report.passed,true);assert.equal(report.compileOnly,true);assert.equal(report.image,false);
  assert.deepEqual(report.errors,[]);assert.ok(report.phases.find(p=>p.name==='pipeline').ms>40000);
  const source=code.toString();assert.match(source,/fn opticalDepthToSun[\s\S]*?intersectGravityBody\(pos \+ up \* SURFACE_RAY_BIAS, sunDir\)/);
  assert.match(source,/for \(var i = 0; i < 12;/);
  for(const path of ['rhi/webgpu.js','rhi/webgpu-pro-pipelines.js','rhi/webgpu-uniforms.js',
    'shaders/webgpu/ray-sky.js','shaders/webgpu/ray-pass-manifest.js'])
    assert.doesNotMatch(readFileSync(new URL('../'+path,import.meta.url),'utf8'),/primarySkyPlanetaryMiss/);
});
