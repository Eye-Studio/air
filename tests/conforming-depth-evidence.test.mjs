import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyConformingDepthEvidence as verify,readConformingDepthEvidence as readArchive} from '../tools/pack-conforming-depth-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const ARCHIVE_SHA='d01bdfea26f5ef6858de947b12596f4407047b53b63c92df853fefa43dd0a82b';
let files,archive;
if(process.env.AIR_CONFORMING_DEPTH_RAW){
  const root=process.env.AIR_CONFORMING_DEPTH_RAW;
  files=Object.fromEntries(['owner.json','stdout.log','stderr.log',...readdirSync(join(root,'probe')).map(n=>'probe/'+n)].map(n=>[n,readFileSync(join(root,n))]));
  assert.ok(process.env.AIR_CONFORMING_DEPTH_ANALYSIS);files['analysis.json']=readFileSync(process.env.AIR_CONFORMING_DEPTH_ANALYSIS);
}else{
  const bytes=readFileSync(new URL('../docs/evidence/conforming-depth-20261116.zip',import.meta.url));
  assert.equal(sha(bytes),ARCHIVE_SHA);archive=readArchive(bytes);files=archive.files;
}
const summary=verify(files),j=n=>JSON.parse(Buffer.from(files[n])),edit=(n,fn)=>{
  const value=j(n);fn(value);return {...files,[n]:Buffer.from(JSON.stringify(value))};
};
function container(raw=files,replay=summary){
  const all={...raw,'replay.json':Buffer.from(JSON.stringify(replay))},manifest={format:'conforming-depth-evidence-v1',maxUncompressedBytes:64*1024*1024,
    qualification:{coverageAccepted:false,qualityAccepted:false,physicalMissProven:false,continuousAccepted:false,ordinaryAccepted:false,performanceAccepted:false,runtimeActivated:false},
    files:Object.fromEntries(Object.entries(all).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}]))};
  all['manifest.json']=Buffer.from(JSON.stringify(manifest));return all;
}

test('actual two-draw raw replay retains seed predicates, sentinel transitions and unchanged uncovered hits',()=>{
  const r=summary.analysis;assert.equal(r.total.pixels,163840);assert.equal(r.total.seedCovered,132003);assert.equal(r.total.seedUncovered,31837);
  assert.equal(r.seedCovered.finalObjectWins,1809);assert.equal(r.seedCovered.objectNotStrictlyBeforeSeed,0);
  assert.equal(r.seedCovered.statusTransitions['negative-sentinel -> nonnegative'],104);
  assert.equal(r.seedUncovered.statusTransitions['nonnegative -> nonnegative'],237);
  assert.equal(r.seedUncovered.distance.maxAbsolute,0);assert.equal(r.seedUncovered.normalVectorDifference.maxAbsolute,0);
  assert.equal(r.total.distance.maxAbsolute,54.86767578125);assert.equal(r.rows.length,320);
  assert.equal(summary.cleanup.leaseReleased,true);assert.equal(summary.analysisGpuRuns,0);assert.equal(summary.analysisSourceQueries,0);
  for(const k of ['coverageAccepted','qualityAccepted','physicalMissProven','continuousAccepted','ordinaryAccepted','performanceAccepted','runtimeActivated'])assert.equal(summary[k],false);
  if(archive)assert.deepEqual(summary,archive.replay);
});

test('terminal owner, deadline, cleanup, GPU errors and extra frame ledger reject corruption',()=>{
  for(const mutate of [o=>o.passed=false,o=>o.code=1,o=>o.deadlineExpired=true,o=>o.elapsedMs=480001])assert.throws(()=>verify(edit('owner.json',mutate)),/terminal owner/);
  assert.throws(()=>verify({...files,'stdout.log':Buffer.from('missing release')}),/lease release/);
  assert.throws(()=>verify({...files,'stderr.log':Buffer.from('GPU error')}),/stderr/);
  assert.throws(()=>verify(edit('probe/final-progress.json',r=>r.errors.push('GPU error'))));
  assert.throws(()=>verify(edit('probe/final-progress.json',r=>r.samples.push(r.samples[0]))),/two-draw/);
  assert.throws(()=>verify(edit('probe/final-progress.json',r=>r.samples[0].gpuPassTruncated=true)),/timestamps/);
});

test('source/frame/geometry pins, layout, generation and retained source shader cannot drift',()=>{
  const packet=Buffer.from(files['probe/global-relief.bin']);packet[100]^=1;
  assert.throws(()=>verify({...files,'probe/global-relief.bin':packet}));
  const mask=Buffer.from(files['probe/conforming-encoded-source-mask.bin']);mask[16]^=1;
  assert.throws(()=>verify({...files,'probe/conforming-encoded-source-mask.bin':mask}));
  assert.throws(()=>verify({...files,'probe/seeded-actual-primary.wgsl':Buffer.from('fn traceMain(){}')}),/source pin/);
  assert.throws(()=>verify(edit('probe/report.json',r=>r.seedTextures[0].generation++)));
  assert.throws(()=>verify(edit('probe/conforming-seed-identity.json',r=>r.restoration.fieldGeometrySHA256='0'.repeat(64))));
  assert.throws(()=>verify({...files,'probe/primary-canonical-hit0.bin':Buffer.alloc(8)}));
});

test('changed valid raw numeric data cannot hide behind the saved summary',()=>{
  const raw=Buffer.from(files['probe/primary-canonical-hit0.bin']);raw.writeFloatLE(raw.readFloatLE(12)-1,12);
  assert.throws(()=>verify({...files,'probe/primary-canonical-hit0.bin':raw}),/Saved summary/);
  assert.throws(()=>verify(edit('analysis.json',r=>r.total.seedCovered=1)),/Saved summary/);
});

test('ZIP hashes/schema/catalog checked and coherent false replay is independently recomputed',()=>{
  const all=container(),manifest=JSON.parse(all['manifest.json']);manifest.files['analysis.json'].sha256='0'.repeat(64);
  assert.throws(()=>readArchive(zipSync({...all,'manifest.json':Buffer.from(JSON.stringify(manifest))})),/per-file hash/);
  const replay=structuredClone(summary);replay.analysis.total.seedCovered=1;
  assert.throws(()=>readArchive(zipSync(container(files,replay))),/Archived replay/);
  const falseRaw=edit('analysis.json',r=>r.total.seedCovered=1);
  assert.throws(()=>readArchive(zipSync(container(falseRaw,replay))),/Saved summary/);
});

test('ZIP rejects traversal, oversized central expansion and missing raw files before replay',()=>{
  assert.throws(()=>readArchive(zipSync({'../evil':Buffer.alloc(0)})),/safe archive name/);
  const bytes=Buffer.from(zipSync({'owner.json':Buffer.alloc(1)}));
  const at=bytes.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));bytes.writeUInt32LE(64*1024*1024+1,at+24);
  assert.throws(()=>readArchive(bytes),/bounded ZIP member/);
  const missing={...files};delete missing['probe/seed-material.bin'];assert.throws(()=>verify(missing),/required raw file/);
  assert.throws(()=>verify({...files,'probe/../unsafe.json':Buffer.alloc(0)}),/safe bounded raw/);
});

test('archive preserves every original owner/log/probe byte and supplied analyzer summary',()=>{
  const hashes=Object.fromEntries(Object.entries(files).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}]));
  if(archive)for(const [n,entry]of Object.entries(hashes))assert.deepEqual(archive.manifest.files[n],entry);
  assert.ok(Object.keys(hashes).length>=40);assert.ok(hashes['analysis.json']);
});
