import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readLocalVisibilityLoopRhiEvidence} from '../tools/local-visibility-loop-rhi-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/local-visibility-loop-rhi-20261112/',import.meta.url),[]);
const read=name=>e.blob(e.archive.cases.loop.files[name]);
const verify=overrides=>readLocalVisibilityLoopRhiEvidence('',{read:async name=>overrides?.[name]??read(name)});
const sha=b=>createHash('sha256').update(b).digest('hex');
function repin(overrides){
  const manifest=JSON.parse(read('probe/manifest.json'));
  for(const[name,b]of Object.entries(overrides))manifest.pins[name.slice(6)]={bytes:b.length,sha256:sha(b)};
  return{...overrides,'probe/manifest.json':Buffer.from(JSON.stringify(manifest))};
}

test('real character full-RHI images/HDR are exact but four strict cost states remain rejected',async()=>{
  assert.equal(e.manifest.sha256,'d088f6151da5fef4bbe68d54a70c1ad2903803eae780a11fd7d8743231cf2920');
  const r=await verify();assert.deepEqual(r,e.manifest.result);
  assert.equal(r.imagesExact,true);assert.equal(r.hdrExact,true);assert.equal(r.performanceAccepted,false);
  assert.deepEqual(r.states.filter(s=>!s.accepted).map(s=>[s.mode,s.pose]),[[0,1],[2,0],[2,1],[2.5,0]]);
  assert.equal(r.resourcesReleased,168);assert.ok(r.actorPixels>100&&r.shadowPixels>0);
  const failed=JSON.parse(read('failed-preflight/owner.json'));assert.equal(failed.code,1);assert.equal(failed.deadlineExpired,false);
});

test('archived source snapshots match the retained renderer provenance, not current research defaults',()=>{
  const provenance=JSON.parse(read('probe/renderer-sources.json'));
  for(const row of provenance.files)assert.equal(sha(e.blob(e.archive.cases.loop.sources[row.relativePath])),row.sha256);
  const pair=JSON.parse(read('probe/local-shadow-pair-pipelines.json'));
  assert.equal(pair.reuseEquivalentSource,true);
  for(const row of pair.pipelines){assert.equal(row.alternatives.length,4);assert.equal(new Set(row.alternatives.map(a=>a.sha256)).size,1);}
});

test('repinned raw HDR and displayed-image corruption reject even with authentic remaining metadata',async()=>{
  const name='probe/cohort1-state0.hdr.bin',raw=Buffer.from(read(name));raw[0]^=1;
  const meta=JSON.parse(read('probe/cohort1-state0.hdr.json'));meta.sha256=sha(raw);
  await assert.rejects(verify(repin({[name]:raw,'probe/cohort1-state0.hdr.json':Buffer.from(JSON.stringify(meta))})),/HDR/);
  const image='probe/cohort1-state0.rgba',bytes=Buffer.from(read(image));bytes[0]^=1;
  await assert.rejects(verify(repin({[image]:bytes})),/Exact complete frame/);
});

test('repinned alternate shader and source reuse claims cannot substitute another computation',async()=>{
  const report=JSON.parse(read('probe/report.json')),row=report.physicalResourceSharing.pair.pipelines[0];
  const name='probe/'+row.alternatives[0].sourceFile,source=Buffer.concat([read(name),Buffer.from('\n// not the candidate')]);
  row.alternatives[0].sha256=sha(source);
  await assert.rejects(verify(repin({[name]:source,'probe/report.json':Buffer.from(JSON.stringify(report))})));
});

test('matching HDR summaries cannot admit nonfinite baseline radiance',async()=>{
  const name='probe/cohort0-state0.hdr.bin',raw=Buffer.from(read(name));raw.writeUInt16LE(0x7e00,0);
  const meta=JSON.parse(read('probe/cohort0-state0.hdr.json'));meta.sha256=sha(raw);
  await assert.rejects(verify(repin({[name]:raw,'probe/cohort0-state0.hdr.json':Buffer.from(JSON.stringify(meta))})),/Nonfinite HDR/);
});
