import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('actual framegraph mapped-atmosphere run preserves scope and original executed source',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/rocket-atmosphere-map-framegraph-20261113/gpu.zip',import.meta.url)));
  const json=n=>JSON.parse(Buffer.from(files[n]));
  assert.equal(json('owner.json').passed,true);assert.equal(json('owner.json').deadlineExpired,false);
  const q=json('qualification.json');assert.equal(q.executionPassed,true);assert.equal(q.mapCoverage,false);
  assert.equal(q.visualAccepted,false);assert.equal(q.performanceAccepted,false);
  assert.equal(q.cpuSubmitIncludesFence,true);assert.equal(q.guardReviewFixesGpuReexecuted,false);
  const r=json('probe/report.json');assert.equal(r.gpu.calls,28);
  for(const i of r.images)assert.equal(createHash('sha256').update(files['probe/'+i.name+'.rgba']).digest('hex'),i.sha256);
  assert.equal(json('probe/mapped-atmosphere.json').enabled,true);
  const old=Buffer.from(files['executed-rhi__webgpu-frame-targets.js']).toString();
  assert.match(old,/if\(passId==='atmosphere'&&proPassOptions.atmosphereShadowMap\)/);
  assert.doesNotMatch(old,/Atmosphere shadow owner belongs to another renderer/);
});
