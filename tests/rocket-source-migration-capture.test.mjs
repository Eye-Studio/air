import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';
import {validateRocketSourceMigrationCapture,validateRocketUiLightingCapture} from '../tools/rocket-camera-residency-evidence.mjs';

const root=new URL('../docs/evidence/rocket-source-migration-20261111/',import.meta.url);
const sha=b=>createHash('sha256').update(b).digest('hex');
const manifest=JSON.parse(readFileSync(new URL('manifest-v2.json',root)));
const zipped=readFileSync(new URL('capture-v2.json.gz',root));
assert.equal(zipped.length,manifest.bytes);assert.equal(sha(zipped),manifest.sha256);
const archive=JSON.parse(gunzipSync(zipped,{maxOutputLength:128*1024*1024}));
assert.equal(archive.version,2);assert.deepEqual(archive.parents,manifest.parents);
const expected=[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
];
assert.equal(archive.parents.length,expected.length);
const records={...archive.blobs},parents=[];
for(const[i,p]of archive.parents.entries()){
  assert.equal(p.archive,expected[i][0]);assert.equal(p.sha256,expected[i][1]);
  const bytes=readFileSync(new URL(p.archive,root));assert.equal(bytes.length,p.bytes);assert.equal(sha(bytes),p.sha256);
  const parent=JSON.parse(gunzipSync(bytes,{maxOutputLength:128*1024*1024}));parents.push(parent);
  Object.assign(records,parent.blobs);
}
const cache=new Map();
function blob(ref){
  if(!cache.has(ref.sha256)){
    let bytes;
    if(ref.codec){
      assert.equal(ref.codec,'prefix-u32-patch/v1');assert.equal(ref.base.codec,undefined);
      const base=blob(ref.base);assert.ok(ref.bytes<=base.length&&ref.bytes%4===0);
      assert.ok(ref.patch.length<=64);const seen=new Set();bytes=Buffer.from(base.subarray(0,ref.bytes));
      for(const[index,value]of ref.patch){
        assert.ok(Number.isInteger(index)&&index>=0&&index<ref.bytes/4&&!seen.has(index));seen.add(index);
        assert.ok(Number.isInteger(value)&&value>=0&&value<=0xffffffff);bytes.writeUInt32LE(value,index*4);
      }
    }else{
      const row=records[ref.sha256];assert.ok(row);bytes=Buffer.from(row.base64,'base64');assert.equal(bytes.length,row.bytes);
    }
    assert.equal(sha(bytes),ref.sha256);cache.set(ref.sha256,bytes);
  }
  const bytes=cache.get(ref.sha256);assert.equal(bytes.length,ref.bytes);return bytes;
}
const file=path=>blob(archive.cases.migration.files[path]);
const json=path=>JSON.parse(file(path));
const packet=path=>{const b=file(path);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));};
function input(){
  const images={};for(const name of ['ground','horizon','sky']){
    images['view-'+name]=PNG.sync.read(file('probe/view-'+name+'.png')).data;
    assert.ok(images['view-'+name].equals(file('probe/view-'+name+'.rgba')));
  }
  const committed=json('probe/committed-status.json');
  return{fixture:json('probe/fixture.json'),settings:json('probe/input-settings.json'),
    prepared:{...committed,reliefSource:committed.source},owner:json('owner.json'),
    packet:packet('probe/global-relief.bin'),actorPacket:packet('probe/actor-relief.bin'),
    actorPointFrame:json('probe/actor-point-frame.json'),report:json('probe/view-sweep.json'),images,
    uiLightingProfile:json('probe/authored-ui-lighting.json'),migration:json('probe/source-migration.json')};
}

test('actual asynchronous source-bank publication retains old source during 8089 frames and matches ready initial-pair images',()=>{
  const raw=input(),value=validateRocketSourceMigrationCapture(raw);
  assert.equal(value.admission,'committed-request');assert.equal(value.sourceMigration,true);
  assert.equal(value.transitionFrames,8089);assert.equal(raw.owner.pid,28440);assert.equal(raw.owner.code,0);
  const interim=raw.migration.frames;
  assert.equal(summarizeMs(interim.flatMap(f=>f.gpu.map(g=>g.gpuFrameMs))).medianMs,10.420224);
  assert.equal(summarizeMs(interim.map(f=>f.wallMs)).p95Ms,17.78219999995781);
  for(const name of ['ground','horizon','sky']){
    const reference=blob(parents[1].cases.uiLighting.files['probe/view-'+name+'.rgba']);
    assert.ok(raw.images['view-'+name].equals(reference),'Actual committed output equals initial-pair output');
  }
  for(const row of json('probe/source-provenance.json').files)blob(archive.sources[row.sha256]);
  for(const row of raw.uiLightingProfile.sources)blob(archive.sources[row.sha256]);
  assert.equal(archive.cases.migration.files['probe/actor-relief.bin'].patch.length,5);
  const witness=json('probe/witness.json');assert.deepEqual(witness.errors,[]);assert.deepEqual(witness.diagnostics,[]);
  assert.match(file('stdout.log').toString(),/pending":0/);
});

test('static pair acceptance cannot replace migration evidence; inconsistent source, field, timings and readiness reject',()=>{
  assert.throws(()=>validateRocketUiLightingCapture(input()),/own before\/after/);
  for(const mutate of [
    v=>{v.settings.ordinarySourceMigration=false;},
    v=>{v.migration.initial.source.current='point-pair-v3-v4';},
    v=>{v.migration.frames[0].source.current='full';},
    v=>{v.migration.frames[0].gpu=[];},
    v=>{v.migration.frames[0].gpu[0].gpuFrameMs=NaN;},
    v=>{v.migration.committed.source.state='compiling';},
    v=>{v.actorPacket[0]=4;},
    v=>{v.actorPointFrame.length=64;},
  ]){const value=input();mutate(value);assert.throws(()=>validateRocketSourceMigrationCapture(value));}
});
