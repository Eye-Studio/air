import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';
const base=new URL('../docs/evidence/planet-imagery-composite-cpu-20261111/',import.meta.url);
const bytes=readFileSync(new URL('capture.json.gz',base)),manifest=JSON.parse(readFileSync(new URL('manifest.json',base)));
const archive=JSON.parse(gunzipSync(bytes)),r=archive.receipt;
const hash=b=>createHash('sha256').update(b).digest('hex');
test('CPU publication receipt retains exact pre-worker source and synthetic limitations',()=>{
  assert.equal(bytes.length,manifest.bytes);assert.equal(hash(bytes),manifest.sha256);
  for(const source of Object.values(archive.sources))assert.equal(hash(Buffer.from(source.base64,'base64')),source.sha256);
  assert.equal(r.fixture.synthetic,true);assert.equal(r.fixture.atlasEdge,1024);assert.equal(r.fixture.tileEdge,512);
  assert.match(r.scope,/not browser FPS/);
  for(const source of r.sources)assert.ok(Object.values(archive.sources).some(s=>s.sha256===source.sha256));
});
test('whole-publication work is significant but batches do not prove a333ms browser frame',()=>{
  assert.deepEqual(r.cases.map(c=>c.detailCount),[0,4,8]);
  for(const c of r.cases){
    const measured=c.raw.filter(x=>x.phase==='measurement');assert.equal(measured.length,3);
    assert.equal(new Set(c.raw.map(x=>x.outputSha256)).size,1);
    for(const run of measured){
      assert.equal(run.batches.length,64);
      for(const [i,b]of run.batches.entries()){
        assert.equal(b.row,i*16);assert.equal(b.height,16);
        for(const key of ['composeMs','copyMs','activeMs','yieldMs','wholeMs'])assert.ok(Number.isFinite(b[key])&&b[key]>=0);
      }
      assert.ok(Math.abs(run.activeBatchMs-run.batches.reduce((sum,b)=>sum+b.activeMs,0))<1e-6);
    }
    const active=summarizeMs(measured.map(x=>x.activeBatchMs));
    const batches=summarizeMs(measured.flatMap(x=>x.batches.map(b=>b.activeMs)));
    assert.ok(active.medianMs>100);assert.ok(batches.p95Ms<20);
  }
});
