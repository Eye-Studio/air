import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const root=new URL('../docs/evidence/specular-coarse-profile-20261107/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
const sha=b=>createHash('sha256').update(b).digest('hex');
function load(name){
  const entry=manifest.files.find(x=>x.file===name+'.gz');assert.ok(entry);
  const bytes=gunzipSync(readFileSync(new URL(entry.file,root)),{maxOutputLength:1024*1024});
  assert.equal(bytes.length,entry.bytes);assert.equal(sha(bytes),entry.sha256);return bytes;
}
const json=name=>JSON.parse(load(name).toString('utf8').replace(/^\uFEFF/,''));
const ids=['specularPrepare','specularExpand','specularLighting','specularSolarLighting','specularCompose'];

test('coarse profile retains all eight checked native outputs and strict browser mismatch',()=>{
  const bytes=load('profile-stdout.log');assert.equal(sha(bytes),'be2f0dba3e611366da4cc946c454c8bf329f5f34c7b784e10e3e58b605f8770e');
  const rows=bytes.toString('utf8').trim().split(/\r?\n/).map(x=>JSON.parse(x));
  assert.equal(rows.length,15);assert.equal(rows[0].shaderMode,'optimized');assert.equal(rows[0].validation,true);
  assert.equal(rows[0].shaderDebug,false);assert.equal(rows[1].backend,'Vulkan');assert.equal(rows[1].profileStages,true);
  assert.equal(rows[1].captureSha256,'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d');
  assert.equal(rows[1].repeats,8);assert.equal(rows[1].reheat,0);assert.equal(rows[1].omit,null);assert.equal(rows[1].mutateInput,false);
  assert.deepEqual(rows.slice(2,7).map(x=>x.stage),ids);
  const samples=rows.slice(7);assert.equal(samples.length,8);
  for(const [i,row]of samples.entries()){
    assert.equal(row.repeat,i);assert.equal(row.exact,false);assert.equal(row.performanceAccepted,false);
    assert.equal(row.mismatchedHalfWords,460);assert.equal(row.nonfiniteHalfWords,0);assert.equal(row.maxAbsoluteError,.087890625);
    assert.equal(row.outputSha256,'6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39');
    assert.deepEqual(row.stageDispatchMs.map(s=>s.id),ids);
    assert.ok(row.gpuDispatchMs>0&&row.stageDispatchMs.every(s=>Number.isFinite(s.ms)&&s.ms>0));
    assert.ok(row.stageDispatchMs.reduce((n,s)=>n+s.ms,0)<=row.gpuDispatchMs);
    const hot=row.stageDispatchMs[1].ms+row.stageDispatchMs[3].ms;
    assert.ok(hot/row.gpuDispatchMs>(i===0?.8:.9));
  }
  assert.deepEqual(samples.map(x=>x.gpuDispatchMs),[79.482016,19.56848,19.361472,19.627904,19.450432,19.558592,19.388096,20.613984]);
  const guard=json('profile-guard.json');assert.equal(guard.childId,25724);assert.equal(guard.exitCode,1);
  assert.equal(guard.failure,null);assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.performanceAccepted,false);
  assert.equal(guard.binarySha256,'92d9ff44d3041299e9a141b4985cf18cd545205035fcf3149949ee69bd62340a');
  assert.equal(guard.clockPolicy,'unaltered');assert.equal(guard.jobBytes,6*1024**3);
  assert.match(load('profile-stderr.log').toString(),/Replay output is not bit-exact/);
});

test('empty environment failure remains a rejected pre-GPU run, not another timing sample',()=>{
  assert.equal(load('rejected-empty-env-stdout.log').length,0);
  assert.match(load('rejected-empty-env-stderr.log').toString(),/AIR_REPLAY_COMPILE_PHASES must be 0 or 1/);
  const guard=json('rejected-empty-env-guard.json');assert.equal(guard.childId,13696);
  assert.equal(guard.exitCode,1);assert.equal(guard.failure,null);assert.deepEqual(guard.cleanupErrors,[]);
  assert.equal(guard.performanceAccepted,false);
});
