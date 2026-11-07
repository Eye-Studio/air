import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const root=new URL('../docs/evidence/specular-tile-profile-20261107/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
const sha=b=>createHash('sha256').update(b).digest('hex');
function get(name){
  const entry=manifest.files.find(x=>x.file===name+'.gz');assert.ok(entry);
  const bytes=gunzipSync(readFileSync(new URL(entry.file,root)),{maxOutputLength:1024*1024});
  assert.equal(bytes.length,entry.bytes);assert.equal(sha(bytes),entry.sha256);return bytes;
}
const json=name=>JSON.parse(get(name).toString('utf8').replace(/^\uFEFF/,''));
const ids=['specularPrepare','specularExpand','specularLighting','specularSolarLighting','specularCompose'];

test('480 native tile-stage intervals reproduce exact tick conversion and unchanged stage sums',()=>{
  const raw=get('stdout.log');assert.equal(sha(raw),'b4b1824b22d3a722835ab7514c7423c17b23b1dab7a7afba13e3eb1ce041a8ac');
  const all=raw.toString().trim().split(/\r?\n/).map(x=>JSON.parse(x)),samples=all.slice(7);
  assert.equal(all.length,15);assert.equal(all[1].profileStages,true);assert.equal(all[1].repeats,8);assert.equal(all[1].reheat,0);
  assert.equal(all[1].captureSha256,'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d');
  assert.equal(samples.length,8);
  for(const [repeat,row]of samples.entries()){
    assert.equal(row.repeat,repeat);assert.equal(row.timestampPeriodNs,1);assert.equal(row.tileStageDispatchMs.length,60);
    assert.equal(row.outputSha256,'6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39');
    assert.equal(row.exact,false);assert.equal(row.mismatchedHalfWords,460);assert.equal(row.nonfiniteHalfWords,0);
    assert.equal(row.maxAbsoluteError,.087890625);assert.equal(row.performanceAccepted,false);
    const sums=Array(5).fill(0);let last=0n;
    for(const [i,entry]of row.tileStageDispatchMs.entries()){
      const tile=i/5|0,stage=i%5,x=(tile%4)*256,y=(tile/4|0)*256,width=Math.min(256,788-x),height=Math.min(256,559-y);
      assert.equal(entry.tileIndex,tile);assert.equal(entry.stageIndex,stage);assert.equal(entry.id,ids[stage]);
      assert.deepEqual(entry.tile,{x,y,width,height,workgroupsX:Math.ceil(width/8),workgroupsY:Math.ceil(height/8),dynamicOffset:tile*256});
      assert.match(entry.startTick,/^\d+$/);assert.match(entry.endTick,/^\d+$/);
      const start=BigInt(entry.startTick),end=BigInt(entry.endTick);assert.ok(start>=last&&end>start);last=end;
      assert.equal(entry.ms,Number(end-start)*row.timestampPeriodNs/1e6);assert.equal(entry.measurable,true);
      sums[stage]+=entry.ms;
    }
    assert.deepEqual(row.stageDispatchMs,ids.map((id,i)=>({id,ms:sums[i]})));
    assert.ok(sums.reduce((a,b)=>a+b,0)<=row.gpuDispatchMs);
  }
  assert.deepEqual(samples.map(x=>x.gpuDispatchMs),[19.541728,19.557632,19.503072,19.708128,19.656288,19.489568,19.61392,19.36176]);
  const guard=json('guard.json');assert.equal(guard.childId,31724);assert.equal(guard.exitCode,1);
  assert.equal(guard.failure,null);assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.performanceAccepted,false);
  assert.equal(guard.binarySha256,'1fbfebb7a6744f7f94cd9b2b66dd8a6b43a7909bbb23b8909a498cabc24874ad');
  assert.equal(guard.clockPolicy,'unaltered');assert.equal(guard.jobBytes,6*1024**3);
  assert.match(get('stderr.log').toString(),/Replay output is not bit-exact/);
});

test('native decoder tests and build are retained separately from runtime correctness',()=>{
  assert.match(get('rust-tests.log').toString(),/test result: ok\. 31 passed; 0 failed/);
  assert.match(get('build.log').toString(),/Finished `dev` profile/);
});
