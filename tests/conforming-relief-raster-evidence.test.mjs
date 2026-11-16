import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {zipSync,strToU8} from 'three/examples/jsm/libs/fflate.module.js';
import {createConformingReliefRasterReplay,readConformingReliefRasterEvidence}
  from '../tools/pack-conforming-relief-raster-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const ARCHIVE_SHA='adef4fc0687b6bdd045723c6f340d6fe9e2076be5bdffd197d77f935fc3daca3';
const rawDirectory=process.env.AIR_CONFORMING_RASTER_RAW;
let files,archived;
if(rawDirectory){
  files=Object.fromEntries(['owner.json','stdout.log','stderr.log',...readdirSync(join(rawDirectory,'probe')).map(n=>'probe/'+n)]
    .map(n=>[n,readFileSync(join(rawDirectory,n))]));
}else{
  const bytes=readFileSync(new URL('../docs/evidence/conforming-relief-raster-20261116.zip',import.meta.url));
  assert.equal(sha(bytes),ARCHIVE_SHA);archived=readConformingReliefRasterEvidence(bytes);files=archived.files;
}
const oracle=createConformingReliefRasterReplay(files),replayed=oracle.verify();

test('independent brute/raw query/raster replay preserves exact isolated gates and zero new GPU/source work',()=>{
  assert.equal(replayed.pixels,4225);assert.equal(replayed.triangles,4666);assert.equal(replayed.vertices,2398);
  assert.ok(replayed.records[0].maxErrorMeters<.002);assert.ok(replayed.records[1].minErrorMeters>.5);
  assert.ok(replayed.maxGpuQueryOracleError<.0002);assert.equal(replayed.maxNodeVisits,57);assert.equal(replayed.tailCanaries,3);
  for(const key of ['sourceQueries','restoreRuns','preparationRuns','gpuRuns'])assert.equal(replayed[key],0);
  for(const key of ['fullFrameAccepted','ordinaryRenderAccepted','canonicalScalarAccepted','continuousAccepted',
    'physicsAccepted','nativeParityAccepted','fpsAccepted','runtimeActivated'])assert.equal(replayed[key],false);
  if(archived)assert.deepEqual(replayed,archived.replay);
});

test('corrupted raw depths, empty hits, lost witnesses, control and all tail canaries fail independently',()=>{
  for(const value of [NaN,-1]){
    const baseline=Buffer.from(files['probe/shift-0-hit.bin']);baseline.writeFloatLE(value,12);
    assert.throws(()=>oracle.verify({baseline}));
  }
  const baseline=Buffer.from(files['probe/shift-0-hit.bin']);baseline.writeFloatLE(baseline.readFloatLE(12)+.01,12);
  assert.throws(()=>oracle.verify({baseline}),/2mm/);
  for(const [offset,value,type]of [[44,0,'Float'],[60,0,'UInt32'],[48,1025,'UInt32']]){
    const query=Buffer.from(files['probe/gpu-query.bin']);query['write'+type+'LE'](value,offset);
    assert.throws(()=>oracle.verify({query}));
  }
  const query=Buffer.from(files['probe/gpu-query.bin']);query.writeFloatLE(query.readFloatLE(0)+.01,0);
  assert.throws(()=>oracle.verify({query}),/0.2mm/);
  for(let canary=0;canary<3;canary++){
    const query=Buffer.from(files['probe/gpu-query.bin']);query.writeUInt32LE(0,(4225+canary)*64);
    assert.throws(()=>oracle.verify({query}),/canaries/);
  }
  assert.throws(()=>oracle.verify({control:files['probe/shift-0-hit.bin']}),/control gate/);
});

test('bounded archive schema retains every raw file with exact hashes and rejects corrupted bytes/unsafe names',()=>{
  const payload={...files,'replay.json':strToU8(JSON.stringify(replayed))};
  const manifest={format:'conforming-relief-raster-evidence-v1',maxUncompressedBytes:64*1024*1024,
    qualification:Object.fromEntries(['fullFrameAccepted','ordinaryRenderAccepted','canonicalScalarAccepted','continuousAccepted',
      'physicsAccepted','nativeParityAccepted','fpsAccepted','runtimeActivated'].map(k=>[k,false])),
    files:Object.fromEntries(Object.entries(payload).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}]))};
  const zip=extra=>zipSync({...payload,'manifest.json':strToU8(JSON.stringify(manifest)),...extra},{level:1});
  const decoded=readConformingReliefRasterEvidence(zip({}));assert.deepEqual(Object.keys(decoded.files).sort(),Object.keys(files).sort());
  for(const n of Object.keys(files))assert.deepEqual(decoded.files[n],files[n]);
  const bad=Buffer.from(files['probe/gpu-query.bin']);bad[0]^=1;
  assert.throws(()=>readConformingReliefRasterEvidence(zip({'probe/gpu-query.bin':bad})),/file hash/);
  assert.throws(()=>readConformingReliefRasterEvidence(zip({'../unsafe':new Uint8Array(1)})),/safe archive/);
  const changed=structuredClone(manifest);changed.maxUncompressedBytes=1;
  assert.throws(()=>readConformingReliefRasterEvidence(zip({'manifest.json':strToU8(JSON.stringify(changed))})),/schema/);
  const oversized=Buffer.from(zip({})),end=oversized.length-22,central=oversized.readUInt32LE(end+16);
  oversized.writeUInt32LE(64*1024*1024+1,central+24);
  assert.throws(()=>readConformingReliefRasterEvidence(oversized),/bounded unencrypted ZIP member/);
});

test('packer/oracle has no renderer/source/restore/GPU dependencies or execution',()=>{
  const source=readFileSync(new URL('../tools/pack-conforming-relief-raster-evidence.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/from ['"].*(?:rhi\/|engine\/|static-mesh-query-gpu|restore-conforming)|requestAdapter|requestDevice|spawn\(/);
  assert.equal(JSON.parse(files['owner.json']).code,0);assert.equal(files['stderr.log'].length,0);
  assert.ok(files['probe/raster.wgsl'].length>0&&files['probe/triangle.wgsl'].length>0);
});
