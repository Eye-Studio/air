import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';
import {buildAdaptiveReliefRhiPatch} from '../tools/helpers/adaptive-relief-rhi-patch.mjs';
const zip=readFileSync(new URL('../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(zip),'b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
test('full RHI capture authenticates terminal owner, raw image and timing samples without FPS acceptance',()=>{
  const owner=json('owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const report=json('probe/report.json'),timings=json('probe/timings.json'),witness=json('probe/witness.json');
  assert.deepEqual(witness.errors,[]);assert.deepEqual(witness.diagnostics,[]);
  assert.deepEqual(report.gpu,summarizeMs(timings.gpu.slice(12,40).map(s=>s.gpuFrameMs)));
  for(const image of report.images){
    const decoded=PNG.sync.read(read('probe/'+image.name+'.png'));
    assert.equal(sha(decoded.data),image.sha256);assert.ok(decoded.data.equals(read('probe/'+image.name+'.rgba')));
  }
  assert.equal(json('probe/terrain-primary.json').scalarRetained,true);
  assert.equal(json('probe/adaptive-terrain.json').sourceVersion,4);
});
test('corrected actual-view replay rejects the same packet before GPU compilation under unchanged budgets',()=>{
  const metadata=json('probe/fixture.json'),settings=json('probe/input-settings.json');
  const packet=new Float32Array(Uint8Array.from(read('probe/global-relief.bin')).buffer),u=new Float32Array(124);
  const vec=p=>[p.x,p.y,p.z];u.set(vec(settings.view.camPos),4);u.set(vec(settings.view.bodyCenter),56);
  u[59]=settings.view.cameraHeight;u[89]=settings.frame.gravityBodyRadius??metadata.radius;u.set(vec(settings.view.camForward),72);
  assert.equal(packet[0],4);assert.equal(json('probe/corrected-target-replay.json').preparationAccepted,false);
  assert.throws(()=>buildAdaptiveReliefRhiPatch({frame:u,metadata,scene:{relief:packet,metadata:{origin:metadata.origin}}}),/finite-sample admission/);
});
