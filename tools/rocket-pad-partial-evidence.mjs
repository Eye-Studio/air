import assert from 'node:assert/strict';
import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {decodeRegionalProfileTicks} from './helpers/regional-profile.mjs';
import {assertSinglePointReliefPacket} from '../engine/terrain/relief-source-capability.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');

export function verifyRocketPadPartial(capsule) {
  assert.equal(capsule.schema,1);
  const read=name=>{const p=capsule.entries[name];assert.ok(p,name);const b=Buffer.from(p.base64,'base64');
    assert.equal(b.length,p.bytes);assert.equal(hash(b),p.sha256);return b;};
  const json=name=>JSON.parse(read(name));
  const owner=json('owner.json');assert.equal(owner.code,1);assert.equal(owner.passed,false);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.signal,null);assert.equal(owner.killError,null);
  assert.match(read('stderr.log').toString(),/assert.ok\(difference>100\)/);
  assert.deepEqual(json('probe/failed-validation.json'),{errors:[]});
  assert.equal(json('probe/fixture.json').preset,'rocket-pad-profile');
  assert.equal(json('probe/params.json').lineLighting,true);
  const frame=read('probe/frame.bin');assert.equal(frame.length,512);assert.equal(frame.readFloatLE(90*4),0);
  const relief=read('probe/scene-18.bin');
  assertSinglePointReliefPacket(new Float32Array(relief.buffer.slice(relief.byteOffset,relief.byteOffset+relief.byteLength)));
  assert.ok(read('probe/single-point-v3-specularSolarLighting.wgsl').includes(Buffer.from('globalSupportReach')));
  assert.deepEqual(json('probe/source-root.json'),{revision:'7fe568d17a4661dd1d1fd3847addded72014bb0a',trackedDirty:false,explicit:true});
  const rows=json('probe/queued-profile-progress.json');assert.equal(rows.length,128);
  const seen=new Set();
  for(const row of rows){
    assert.equal(row.terrain,'resident');assert.equal(row.warmup,row.sample<16);
    assert.ok(Number.isInteger(row.sample)&&row.sample>=0&&row.sample<64);
    assert.equal(typeof row.profile,'boolean');assert.ok(!seen.has(row.file));seen.add(row.file);
    assert.equal(row.file,`queued-profile-resident-${row.sample}-${row.profile?'stages':'grouped'}.bin`);
    const stages=row.stages.map(({ms,...r})=>r);
    assert.deepEqual(decodeRegionalProfileTicks(read('probe/'+row.file),stages),{totalMs:row.totalMs,stages:row.stages});
  }
  const median=x=>{const a=x.toSorted((a,b)=>a-b);return(a[(a.length-1)>>1]+a[a.length>>1])/2;};
  const retained=rows.filter(r=>!r.warmup),grouped=retained.filter(r=>!r.profile),profiled=retained.filter(r=>r.profile);
  assert.equal(grouped.length,48);assert.equal(profiled.length,48);
  return {passed:false,ownerFailure:'reflection omission witness below required threshold; overall capture NOT accepted',
    samplesPerMode:48,groupedMedianMs:median(grouped.map(r=>r.totalMs)),
    groupedP90Ms:grouped.map(r=>r.totalMs).toSorted((a,b)=>a-b)[43],
    stages:[...new Set(profiled[0].stages.map(r=>r.name))].map(name=>({name,
      medianMs:median(profiled.map(r=>r.stages.filter(s=>s.name===name).reduce((sum,s)=>sum+s.ms,0)))})),
    scope:'Partial resident core timestamps only; no rigid, post/optics, UI, presentation, relief-only cohort, accepted image or ordinary Rocket FPS claim'};
}

export function unpackRocketPadPartial(bytes){return JSON.parse(gunzipSync(bytes));}
async function pack(root,out){
  const entries={},omitted={};
  const add=async name=>{const b=await readFile(join(root,name));entries[name]={bytes:b.length,sha256:hash(b),base64:b.toString('base64')};};
  for(const name of ['owner.json','stdout.log','stderr.log'])await add(name);
  for(const name of await readdir(join(root,'probe'))){
    const path='probe/'+name,b=await readFile(join(root,path));
    if(/\.(json|wgsl|mjs|js)$/.test(name)||name==='frame.bin'||/^scene-.*\.bin$/.test(name)
      ||name==='resident-terrain.bin'||/^queued-profile-.*\.bin$/.test(name))await add(path);
    else omitted[path]={bytes:b.length,sha256:hash(b)};
  }
  const capsule={schema:1,entries,omitted},summary=verifyRocketPadPartial(capsule);
  const bytes=gzipSync(Buffer.from(JSON.stringify(capsule)),{level:9});await mkdir(out,{recursive:true});
  await writeFile(join(out,'partial.json.gz'),bytes,{flag:'wx'});
  await writeFile(join(out,'summary.json'),JSON.stringify({...summary,gzipBytes:bytes.length,gzipSha256:hash(bytes)},null,2),{flag:'wx'});
  console.log(JSON.stringify({summary,gzipBytes:bytes.length,gzipSha256:hash(bytes)}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){assert.ok(process.argv[2]&&process.argv[3]);await pack(resolve(process.argv[2]),resolve(process.argv[3]));}
