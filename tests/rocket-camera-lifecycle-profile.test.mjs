import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';

const root=new URL('../docs/evidence/rocket-camera-lifecycle-20261111/',import.meta.url);
const sha=b=>createHash('sha256').update(b).digest('hex');
const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
const zipped=readFileSync(new URL('capture.json.gz',root));
assert.equal(zipped.length,manifest.bytes);assert.equal(sha(zipped),manifest.sha256);
const report=JSON.parse(gunzipSync(zipped,{maxOutputLength:8*1024*1024}));

test('real camera feedback remains resident after the actual dual-point publication',()=>{
  assert.equal(report.schema,1);assert.equal(report.commits,1);assert.equal(report.preparations,1);assert.equal(report.disposals,1);
  assert.equal(report.requests.length,7);
  assert.equal(report.cases.length,3);
  assert.match(report.scope,/fake GPU commit port/);
  for(const row of report.requests){assert.equal(row.status,200);assert.match(row.sha256,/^[a-f0-9]{64}$/);}
  assert.deepEqual(report.cases.map(c=>c.mode),['stationary','millimetre-drift','slow-turn']);
  for(const c of report.cases){
    assert.deepEqual(c.before,c.after,'No repeated load/prepare/publication');
    assert.equal(c.frames.length,80);assert.equal(c.status.cameraPointActive,true);
    assert.equal(c.status.residentKey,c.status.desiredKey);assert.equal(c.status.error,null);
    assert.equal(c.status.loadingKey,null);assert.equal(c.status.preparationStage,'idle');
    for(const frame of c.frames){
      assert.equal(frame.schema,4);assert.equal(frame.status,'resident');assert.equal(frame.published,false);
      assert.ok(Number.isFinite(frame.ms)&&frame.ms>=0);
    }
    assert.deepEqual(c.timing,summarizeMs(c.frames.map(f=>f.ms)));
  }
  for(const row of Object.values(report.sources))assert.equal(sha(Buffer.from(row.base64,'base64')),row.sha256);
});
