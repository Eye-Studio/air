import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=readFileSync(new URL('../docs/evidence/direct-shadow-phase-fusion-canonical-cost-20261116.zip',import.meta.url));
assert.equal(bytes.length,65859);
assert.equal(sha(bytes),'818f6a56d7ae962e025e8c4de8a56339688bdeffe71e6880caa353a6b4094b39');
const files=unzipSync(bytes),manifest=JSON.parse(Buffer.from(files['manifest.json']));
assert.equal(manifest.version,1);
assert.equal(manifest.base.path,'docs/evidence/direct-shadow-phase-fusion-point-cost-20261116.zip');
const baseBytes=readFileSync(new URL('../'+manifest.base.path,import.meta.url));
assert.equal(sha(baseBytes),'67c8a0867803ce065ea56af2ff49d74d2bd5b38ab50a7db3060366de5ea64254');
assert.equal(manifest.base.sha256,sha(baseBytes));
const base=unzipSync(baseBytes),read=name=>{
  const ref=manifest.paths[name];assert.ok(ref,name);
  const value=Buffer.from(files['blobs/'+ref.sha256]??base['blobs/'+ref.sha256]);
  assert.equal(value.length,ref.bytes);assert.equal(sha(value),ref.sha256);return value;
};
const json=name=>JSON.parse(read(name)),p='run/probe/';

test('ordinary Direct comparison retains terminal deadline failure, never a cost or image pass',()=>{
  const owner=json('run/owner.json');assert.equal(owner.pid,10888);assert.equal(owner.code,null);
  assert.equal(owner.signal,'SIGKILL');assert.equal(owner.deadlineExpired,true);
  assert.equal(owner.killError,null);assert.equal(owner.passed,false);assert.ok(owner.elapsedMs>=300000);
  assert.deepEqual(json(p+'progress.json'),{phase:'compile',label:'baseline-directLighting'});
  const compiles=json(p+'compiles.json');
  assert.deepEqual(compiles.map(c=>c.label),['primary-trace','baseline-directPrepare']);
  for(const c of compiles)assert.ok(c.ms>0);
  for(const absent of ['report.json','records.json','cost-summary.json','candidate-directShadowQuery.wgsl'])
    assert.equal(manifest.paths[p+absent],undefined,absent+' must not imply unexecuted qualification');
  assert.equal(Object.keys(manifest.paths).some(k=>/mode-.*-timestamps\.bin$/.test(k)),false);
  const fixture=json(p+'fixture.json');assert.equal(fixture.realdata.pointDetail,true);
  assert.equal(fixture.realdata.pointStatus.status,'ready');assert.equal(fixture.realdata.reliefVersion,3);
  const packet=read(p+'scene-18.bin');assert.equal(packet.length,11833716);assert.equal(packet.readFloatLE(0),3);
  assert.equal(json(p+'baseline-manifest.json').bytesPerPixel,16);
  assert.equal(json(p+'candidate-manifest.json').bytesPerPixel,240);
});

test('pending ordinary local shader is exactly rebuilt from recorded canonical parameters',async()=>{
  const h=await loadRayTransport('direct'),params=json(p+'direct-params.json');
  assert.equal(params.globalRelief,true);assert.equal(params.lineLighting,true);
  const graph=h.manifest.buildDirectTransportWGSL(h.ray,params);
  assert.equal(graph.manifest.bytesPerPixel,16);
  for(const [id,file] of [['directPrepare','direct-prepare.wgsl'],['directLighting','direct-lighting.wgsl']])
    assert.equal(read(p+'baseline-'+id+'.wgsl').toString(),graph.files[file]);
  const executedHarness=read(p+'source-tools__direct-shadow-frame-gpu.mjs').toString();
  assert.ok(executedHarness.includes('baseline:fusionCanonicalPolicy?base:legacyBatchReference?laneGraph:'));
  assert.ok(executedHarness.includes("if(fusionPolicy)assert.equal(records.length,640"));
});
