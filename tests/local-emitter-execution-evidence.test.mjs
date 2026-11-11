import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

test('actual dry local-emitter GPU outputs preserve complete scratch and positive shadows',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-emitter-execution-20261111/',import.meta.url),[
    ['../local-emitter-compile-20261111/capture.json.gz','b30d4b32a9053311c0f7d8048e3f255300ee457364c6f2fc9ada6fb27a91e8c0'],
  ]);
  assert.equal(e.manifest.sha256,'f312ec6544eb02944db3b914a84825f49d83c8315b183ac78c0ee4be41c5a680');
  const c=e.archive.cases.execution;
  for(const ref of [...Object.values(c.files),...Object.values(c.sources)])e.blob(ref);
  const bytes=name=>e.blob(c.files[name]),json=name=>JSON.parse(bytes(name));
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const r=json('probe/report.json'),execution=json('probe/execution-report.json');
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.deepEqual(r.execution,execution);
  assert.equal(execution.resourcesDestroyed,28);assert.equal(execution.passed,true);
  assert.deepEqual(r.enabledLimits,{maxStorageBuffersPerShaderStage:8,maxStorageTexturesPerShaderStage:8});
  const old=JSON.parse(e.blob(e.parents[0].cases['serial-compile'].files['probe/report.json']));
  assert.deepEqual(r.records.map(x=>x.sha256),old.records.map(x=>x.sha256),'Exactly the previously compiled kernels');
  const seed=bytes('probe/execution-seed.f32.bin');assert.equal(seed.length,64*384);
  const floats=b=>new Float32Array(b.buffer,b.byteOffset,b.length/4),colors={};
  assert.deepEqual(execution.cases.map(x=>x.name),['ambient','headlamp-clear','headlamp-blocked','line-clear','line-blocked',
    'both-clear','both-blocked','shadows-off','sampled','hard']);
  for(const row of execution.cases){
    const a=bytes('probe/execution-'+row.name+'-canonical.bin'),b=bytes('probe/execution-'+row.name+'-candidate.bin');
    assert.equal(a.length,seed.length);assert.ok(a.equals(b));assert.equal(sha(a),row.canonicalSha256);
    const values=floats(a);assert.ok(values.every(Number.isFinite));
    colors[row.name]=Array.from(values.slice(368/4,368/4+3));assert.deepEqual(colors[row.name],row.firstColor);
    for(let i=0;i<64;i++){
      if(i%16===7||i%16===8)assert.ok(a.subarray(i*384,(i+1)*384).equals(seed.subarray(i*384,(i+1)*384)));
      for(let j=0;j<384;j++)if(j<368||j>=380)assert.equal(a[i*384+j],seed[i*384+j],'Only leaf.color may change');
      const col=Array.from(values.slice((i*384+368)/4,(i*384+380)/4));
      if(i%16===2)assert.deepEqual(col,[0,0,0],'Miss remains zero');
      if(i%16===3)assert.deepEqual(col,Array.from(floats(seed).slice((i*384+272)/4,(i*384+284)/4)),'Unshaded albedo retained');
    }
  }
  const energy=a=>a.reduce((sum,v)=>sum+v,0);
  for(const lamp of ['headlamp','line']){
    assert.ok(energy(colors[lamp+'-clear'])>energy(colors.ambient));
    assert.ok(energy(colors[lamp+'-blocked'])<energy(colors[lamp+'-clear']));
  }
  assert.deepEqual(colors['shadows-off'],colors['both-clear']);
  assert.match(execution.scope,/not wet\/direct\/full-frame\/FPS/);
});
