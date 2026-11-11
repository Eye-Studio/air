import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyLocalShadowRhi} from '../tools/local-shadow-method-rhi-evidence.mjs';
test('dead-source cleanup preserves48frames/20Naga modules but fails two tail gates',async()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-live-code-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'3c9db3194d4beb668a92d38cf742e2360b2e93518b07724f6183aed3efc5704b');
  const files=e.archive.cases.rhi.files;
  const read=async name=>{assert.ok(files[name],name);return e.blob(files[name]);};
  const r=await verifyLocalShadowRhi(read);assert.equal(r.imagesExact,true);assert.equal(r.resourcesReleased,183);
  assert.equal(r.performanceAccepted,false);
  assert.deepEqual(r.states.filter(s=>s.medianRatio>1.05||s.p95Ratio>1.05).map(s=>[s.mode,s.pose]),[[2,1],[2.5,0]]);
  const m=JSON.parse(await read('naga/report.json'));assert.equal(m.passed,true);assert.equal(m.records.length,20);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(await read('naga/local-shadow-method.js')),m.specializerSha256);
  assert.equal(m.specializerSha256,'4fd83c19db376e5a901d2dde6968c14ce3d3271e4819e1e26fd514777e3a7af9');
  const p=JSON.parse(await read('probe/renderer-sources.json'));
  assert.equal(p.files.find(f=>f.relativePath==='shaders/webgpu/local-shadow-method.js').sha256,m.specializerSha256);
  assert.equal(new Set(m.records.map(s=>s.name)).size,20);
  for(const s of m.records){
    const code=await read('naga/'+s.name+'.wgsl'),log=JSON.parse(await read('naga/'+s.name+'.log'));
    assert.equal(s.passed,true);assert.equal(sha(code),s.sha256);assert.equal(code.length,s.bytes);
    assert.equal(log.status,0);assert.equal(log.signal,null);assert.equal(log.error,null);assert.match(log.stdout,/PASS Naga/);
    assert.ok(!code.toString().includes('var groundSurface ='));
  }
});
