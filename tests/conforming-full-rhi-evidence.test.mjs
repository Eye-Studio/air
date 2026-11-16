import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {zipSync,strToU8} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyConformingFullRhiEvidence as verify,readConformingFullRhiEvidence as readArchive}
  from '../tools/pack-conforming-full-rhi-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const ARCHIVE_SHA='d1ae32461dec18401bcdfd734d49f00ec30364599dd2e7e5dc5cef9468e4346a';
const rawDirectory=process.env.AIR_CONFORMING_FULL_RHI_RAW;
let files,archive;
if(rawDirectory)files=Object.fromEntries(['owner.json','stdout.log','stderr.log',...readdirSync(join(rawDirectory,'probe')).map(n=>'probe/'+n)]
  .map(n=>[n,readFileSync(join(rawDirectory,n))]));
else{
  const bytes=readFileSync(new URL('../docs/evidence/conforming-full-rhi-20261116.zip',import.meta.url));
  assert.equal(sha(bytes),ARCHIVE_SHA);archive=readArchive(bytes);files=archive.files;
}
const summary=verify(files),json=n=>JSON.parse(files[n]);
const change=(name,edit)=>{const value=json(name);edit(value);return {...files,[name]:Buffer.from(JSON.stringify(value))};};

test('actual six-cohort GPU/CPU/counters replay with nearest-rank raw pooling and historical drift retained',()=>{
  assert.deepEqual(summary.cohorts.map(c=>c.gpu.medianMs),[10.092544,8.192,8.126464,8.84736,8.781824,8.060928]);
  assert.equal(summary.reference.gpu.samples,48);assert.equal(summary.candidate.gpu.samples,48);
  assert.equal(summary.reference.gpu.medianMs,8.84736);assert.equal(summary.candidate.gpu.medianMs,8.126464);
  assert.equal(summary.reference.gpu.p95Ms,10.15808);assert.equal(summary.candidate.gpu.p95Ms,8.192);
  assert.ok(Math.abs(summary.reference.submit.medianMs-1.0084)<1e-9);assert.ok(Math.abs(summary.candidate.submit.medianMs-1.3745)<1e-9);
  assert.equal(summary.reference.warmGpu.samples,24);assert.equal(summary.candidate.inclusiveGpu.samples,72);
  assert.equal(summary.initialGpuFrameExcluded,1);assert.equal(summary.cleanup.leaseReleased,true);
  for(const c of summary.cohorts){assert.equal(c.counters.writeBufferCalls,c.candidate?9:7);assert.equal(c.counters.writeBufferBytes,c.candidate?7296:6656);}
  for(const key of ['performanceAccepted','ordinaryAccepted','fullFrameQualityAccepted','canonicalScalarAccepted',
    'continuousAccepted','physicsAccepted','fpsAccepted','runtimeActivated'])assert.equal(summary[key],false);
  assert.equal(summary.coverageCountsAvailable,false);assert.equal(summary.coveredFallbackAttributionAvailable,false);
  assert.equal(summary.hdrAvailable,false);assert.equal(summary.rawTimestampTicksAvailable,false);
  if(archive)assert.deepEqual(summary,archive.replay);
});

test('all PNG/raw hashes repeat within role; final LDR differences are diagnostics, not an invented gate',()=>{
  assert.deepEqual(summary.imageHashes.reference,['820763dfaeffb2725def4c02e70ffaeb34ddf90756c8d07b87d1d1506b2ac979']);
  assert.deepEqual(summary.imageHashes.candidate,['e8242a8bf344cd608e907738923fee80d1c498f9c36e6380fb7d45b2aa8a2939']);
  for(const difference of summary.imageDiffs){
    assert.equal(difference.changedPixels,4521);assert.equal(difference.maxRGB255,90);assert.equal(difference.alphaChanged,0);
    assert.equal(difference.maeRGB255,.0520751953125);assert.equal(difference.rmseRGB255,1.382533296318641);
    assert.equal(difference.p99RGB255,0);
  }
});

test('owner/cleanup, source identity, actual encoded mask and host counters reject corruption',()=>{
  assert.throws(()=>verify(change('owner.json',o=>{o.passed=false;})),/terminal owner/);
  assert.throws(()=>verify({...files,'stdout.log':Buffer.from('missing release')}),/lease release/);
  assert.throws(()=>verify({...files,'stderr.log':Buffer.from('GPU error')}),/stderr/);
  assert.throws(()=>verify(change('probe/final-progress.json',r=>{r.errors=['error'];})));
  const mask=Buffer.from(files['probe/conforming-encoded-source-mask.bin']);mask[16]^=1;
  assert.throws(()=>verify({...files,'probe/conforming-encoded-source-mask.bin':mask}),/actual encoded source mask/);
  const packet=Buffer.from(files['probe/global-relief.bin']);packet[80]^=1;
  assert.throws(()=>verify({...files,'probe/global-relief.bin':packet}),/uploaded source packet/);
  assert.throws(()=>verify(change('probe/report.json',r=>{r.cohorts[0].counters[0].buffers=1;})));
});

test('incomplete/truncated timing ledgers and mismatched PNG/raw or repeated role images are detected',()=>{
  assert.throws(()=>verify(change('probe/final-progress.json',r=>{r.samples.pop();})),/complete warm/);
  assert.throws(()=>verify(change('probe/final-progress.json',r=>{r.samples[0].gpuPassTruncated=true;})),/nontruncated/);
  assert.throws(()=>verify(change('probe/report.json',r=>{r.cohorts[0].gpu.pop();})),/16 measured/);
  const bad=Buffer.from(files['probe/seeded-cohort-0.rgba']);bad[0]^=1;
  assert.throws(()=>verify({...files,'probe/seeded-cohort-0.rgba':bad}),/PNG\/raw/);
  const r=json('probe/report.json'),altered=Buffer.from(files['probe/seeded-cohort-3.rgba']);altered[0]^=1;
  r.cohorts[3].image.sha256=sha(altered);
  const changed={...files,'probe/report.json':Buffer.from(JSON.stringify(r)),'probe/seeded-cohort-3.rgba':altered,
    'probe/seeded-cohort-3.png':PNG.sync.write({width:1024,height:640,data:altered})};
  assert.throws(()=>verify(changed),/per-variant image repeatability/);
});

test('archive catalog preserves every raw byte and bounds schema/hash/path/decompression before replay',()=>{
  const payload={...files,'replay.json':strToU8(JSON.stringify(summary))};
  const names=['performanceAccepted','ordinaryAccepted','fullFrameQualityAccepted','canonicalScalarAccepted',
    'continuousAccepted','physicsAccepted','fpsAccepted','runtimeActivated'];
  const manifest={format:'conforming-full-rhi-evidence-v1',maxUncompressedBytes:64*1024*1024,
    qualification:Object.fromEntries(names.map(k=>[k,false])),files:Object.fromEntries(Object.entries(payload).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}]))};
  const zip=extra=>zipSync({...payload,'manifest.json':strToU8(JSON.stringify(manifest)),...extra},{level:1});
  const decoded=readArchive(zip({}));assert.deepEqual(Object.keys(decoded.files).sort(),Object.keys(files).sort());
  for(const n of Object.keys(files))assert.deepEqual(decoded.files[n],files[n]);
  assert.throws(()=>readArchive(zip({'probe/report.json':strToU8('{}')})),/per-file hash/);
  const falseReplay=structuredClone(summary);falseReplay.candidate.gpu.medianMs=0;
  const falseBytes=strToU8(JSON.stringify(falseReplay)),falseManifest=structuredClone(manifest);
  falseManifest.files['replay.json']={bytes:falseBytes.length,sha256:sha(falseBytes)};
  assert.throws(()=>readArchive(zip({'replay.json':falseBytes,'manifest.json':strToU8(JSON.stringify(falseManifest))})),
    /independently recomputed/);
  assert.throws(()=>readArchive(zip({'../unsafe':new Uint8Array(1)})),/safe archive/);
  const oversized=Buffer.from(zip({})),central=oversized.readUInt32LE(oversized.length-22+16);
  oversized.writeUInt32LE(64*1024*1024+1,central+24);assert.throws(()=>readArchive(oversized),/bounded unencrypted/);
});

test('verifier is offline and contains no acquisition/restore/source/GPU execution',()=>{
  const code=readFileSync(new URL('../tools/pack-conforming-full-rhi-evidence.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(code,/restoreConformingTerrainGeometry\(|createPackedReliefSurface|buildRocketPadProfileFixture|requestAdapter|requestDevice|spawn\(/);
  for(const k of ['analysisGpuRuns','analysisSourceQueries','analysisRestoreRuns','analysisPreparationRuns'])assert.equal(summary[k],0);
});
