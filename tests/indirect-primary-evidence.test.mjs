import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {summarizeIndirectFrameTiming,summarizeIndirectStageTiming} from '../tools/helpers/indirect-frame-timing.mjs';
import {summarizeIndirectPrimaryWitnesses} from '../tools/helpers/indirect-primary-witnesses.mjs';
import {packControlledSceneGeometry} from '../tools/helpers/controlled-scene-buffers.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
import {restorePreBorrowedSkyOwner} from './helpers/indirect-owner-source-revision.mjs';
import {restorePrePointProfileFixture} from './helpers/point-profile-source-revision.mjs';
import {restorePreRgbHostSource} from './helpers/rgb-atmosphere-history.mjs';

const root=new URL('../docs/evidence/indirect-primary-frame-20261109/',import.meta.url);
const sha=b=>createHash('sha256').update(b).digest('hex');
const text=b=>b.toString().replaceAll('\r\n','\n');

test('retained primary full-frame evidence authenticates per-frame poison coverage, real house/floor and raw GPU timestamps',()=>{
  const index=JSON.parse(readFileSync(new URL('index.json',root))),runs={};
  assert.deepEqual(Object.keys(index.runs),['preliminary','qualified','profile-qualified']);
  for(const [label,run] of Object.entries(index.runs)){
    const files={};for(const [name,pin] of Object.entries(run.artifacts)){
      assert.match(name,/^[a-zA-Z0-9_.-]+$/);assert.match(pin.file,/^blobs\/[a-f0-9]{64}\.gz$/);
      const stored=readFileSync(new URL(pin.file,root));assert.equal(stored.length,pin.storedBytes);assert.equal(sha(stored),pin.storedSha256);
      const bytes=gunzipSync(stored);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);files[name]=bytes;
    }
    const report=JSON.parse(files['report.json']);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
    for(const [name,pin] of Object.entries(report.pins)){assert.equal(files[name].length,pin.bytes);assert.equal(sha(files[name]),pin.sha256);}
    assert.equal(run.qualifiedCoverage,label!=='preliminary');runs[label]={files,report};
  }
  const prior=JSON.parse(runs['profile-qualified'].files['previous-index.json']);
  assert.deepEqual(prior.runs,{preliminary:index.runs.preliminary,qualified:index.runs.qualified});
  const {files:f,report:r}=runs['profile-qualified'];assert.equal(r.profilePoisoned,true);
  assert.equal(r.width,512);assert.equal(r.height,320);assert.equal(r.samples,6);assert.equal(r.warmFrames,2);
  const frame=Float32Array.from({length:f['frame.bin'].length/4},(_,i)=>f['frame.bin'].readFloatLE(i*4));
  assert.equal(frame[0],r.width);assert.equal(frame[1],r.height);assert.equal(frame[63],1);assert.equal(frame[123],1);
  const geometry=JSON.parse(f['geometry.json']),packed=packControlledSceneGeometry(geometry);
  assert.deepEqual(f['scene-1.bin'],Buffer.from(packed.spheres.buffer));assert.deepEqual(f['scene-6.bin'],Buffer.from(packed.boxes.buffer));
  const witnesses=summarizeIndirectPrimaryWitnesses({frame,geometry,hit:f['target-0.bin'],material:f['target-2.bin'],width:r.width,height:r.height});
  assert.equal(witnesses.passed,true);assert.deepEqual(witnesses,r.witnesses);assert.equal(witnesses.matchedHousePixels,16);
  for(const binding of [1,3]){
    const bytes=f[`target-${binding}.bin`];assert.equal(bytes.length,r.width*r.height*8);
    for(let at=0;at<bytes.length;at+=2)assert.ok(Number.isFinite(decodeHalf(bytes.readUInt16LE(at))),'Primary albedo/UV poison must be overwritten');
  }
  const times=BigUint64Array.from({length:f['timestamps.bin'].length/8},(_,i)=>f['timestamps.bin'].readBigUInt64LE(i*8));
  assert.deepEqual(summarizeIndirectFrameTiming(times,r.samples),r.timing);
  const profile=BigUint64Array.from({length:f['stage-profile-timestamps.bin'].length/8},(_,i)=>f['stage-profile-timestamps.bin'].readBigUInt64LE(i*8));
  assert.deepEqual(summarizeIndirectStageTiming(profile,40),r.stageTiming);
  assert.equal(r.sampleCoverage.length,6);
  const first=f['sample-0-output.bin'];
  for(let sample=0;sample<6;sample++){
    const bytes=f[`sample-${sample}-output.bin`];assert.equal(bytes.length,r.width*r.height*8);assert.deepEqual(bytes,first);
    let positive=0;for(let pixel=0;pixel<r.width*r.height;pixel++){let lit=false;for(let c=0;c<4;c++){
      const value=decodeHalf(bytes.readUInt16LE(pixel*8+c*2));assert.ok(Number.isFinite(value));
      if(c===3)assert.equal(value,7.25);else{assert.ok(value>=0);if(value>1e-5)lit=true;}}
      if(lit)positive++;}
    assert.ok(positive>50);assert.deepEqual(r.sampleCoverage[sample],{sample,positive,pixels:r.width*r.height,allFinite:true,alphaExact:true,equalFirst:true});
  }
  assert.deepEqual(f['target-9.bin'],first,'Diagnostic split passes agree with ordinary timed owner');
  for(const path of ['tools/indirect-primary-frame-gpu.mjs','tools/helpers/indirect-primary-frame-fixture.mjs',
    'tools/helpers/indirect-frame-timing.mjs','tools/helpers/indirect-primary-witnesses.mjs','rhi/webgpu-indirect-continuation.mjs',
    'engine/render/indirect-continuation-plan.mjs','shaders/webgpu/indirect-sky-continuation.mjs'])
    assert.equal(text(f['source-'+path.replaceAll('/','__')]),path==='rhi/webgpu-indirect-continuation.mjs'
      ?restorePreBorrowedSkyOwner(readFileSync(new URL('../'+path,import.meta.url)))
      :path==='tools/helpers/indirect-primary-frame-fixture.mjs'
        ?restorePrePointProfileFixture(readFileSync(new URL('../'+path,import.meta.url)))
      :restorePreRgbHostSource(path,readFileSync(new URL('../'+path,import.meta.url))),path);
  assert.match(text(f['source-tools__indirect-primary-frame-gpu.mjs']),/fill\(0x7e00\)/);
  assert.equal(r.after.liveTickets,0);assert.equal(r.after.slots,0);assert.equal(r.before.busySlots,0);
  assert.equal(r.before.nextTag,360,'Eight ordinary frames plus one diagnostic frame, 40 tiles each');
});
