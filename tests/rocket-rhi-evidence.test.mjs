import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {verifyRocketRhiEvidence} from '../tools/rocket-rhi-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const base=new URL('../docs/evidence/rocket-full-rhi-20261111/',import.meta.url);
const packed=readFileSync(new URL('capture.json.gz',base));
const archive=JSON.parse(gunzipSync(packed));
const file=p=>Buffer.from(archive.files[p].base64,'base64');
const json=p=>JSON.parse(file(p));
function inputs(){return {owner:json('owner.json'),report:json('probe/report.json'),prepared:json('probe/prepared-status.json'),
  timings:json('probe/timings.json'),witness:json('probe/witness.json'),stderr:file('stderr.log').toString()};}
function images(){return Object.fromEntries(['rigid-on','rigid-off'].map(n=>[n,PNG.sync.read(file('probe/'+n+'.png')).data]));}

test('full RHI receipt retains actual source snapshots and recomputes measured full-frame cost',()=>{
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',base)));
  assert.equal(packed.length,manifest.bytes);assert.equal(sha(packed),manifest.sha256);
  assert.equal(Object.keys(archive.sources).length,168);
  for(const entry of [...Object.values(archive.files),...Object.values(archive.sources)])
    assert.equal(sha(Buffer.from(entry.base64,'base64')),entry.sha256);
  const result=verifyRocketRhiEvidence(inputs(),images());
  assert.deepEqual(result,json('derived-evidence.json'));
  assert.equal(result.gpu.medianMs,6.5536);assert.equal(result.measuredFrames,28);
  assert.equal(result.changedPixels,6358);
});
test('a passed declaration cannot hide fallback textures or a GPU error',()=>{
  const a=inputs();a.stderr='Ground texture failed to load: fallback';
  assert.throws(()=>verifyRocketRhiEvidence(a,images()),/Fallback assets/);
  const b=inputs();b.timings.errors.push('validation error');
  assert.throws(()=>verifyRocketRhiEvidence(b,images()));
});
test('missing output stages, truncated timers and recurring allocations are rejected',()=>{
  const a=inputs();delete a.timings.gpu[20].gpuPassMs['pro-output'];
  assert.throws(()=>verifyRocketRhiEvidence(a,images()),/pro-output/);
  const b=inputs();b.timings.gpu[20].gpuPassTruncated=true;
  assert.throws(()=>verifyRocketRhiEvidence(b,images()));
  const c=inputs();c.timings.counters[10].textures=1;
  assert.throws(()=>verifyRocketRhiEvidence(c,images()));
});
test('deadlined owners and fabricated identical black images cannot qualify',()=>{
  const a=inputs();a.owner.deadlineExpired=true;
  assert.throws(()=>verifyRocketRhiEvidence(a,images()));
  const b=inputs(),im=images();for(const bytes of Object.values(im))bytes.fill(0);
  for(const entry of b.witness.images)entry.sha256=sha(im[entry.name]);
  b.witness.changed=0;b.witness.energy=0;
  assert.throws(()=>verifyRocketRhiEvidence(b,im));
});
test('historical tool failures are retained, not relabelled as accepted captures',()=>{
  assert.equal(archive.failedAttempts.length,4);
  assert.deepEqual(archive.failedAttempts.slice(0,3).map(x=>x.owner.passed),[false,false,false]);
  assert.match(archive.failedAttempts[2].coordinatorStop.reason,/Coordinator stopped/);
  // The first image-producing run returned zero but lost its ground texture.
  assert.equal(archive.failedAttempts[3].owner.passed,true);
  assert.match(archive.failedAttempts[3].stderr,/Ground texture failed to load/);
});
