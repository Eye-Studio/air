import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const base=new URL('../docs/evidence/planet-imagery-worker-cpu-20261111/',import.meta.url);
const packed=readFileSync(new URL('capture.json.gz',base)),manifest=JSON.parse(readFileSync(new URL('manifest.json',base)));
const r=JSON.parse(gunzipSync(packed));
const old=JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/planet-imagery-composite-cpu-20261111/capture.json.gz',import.meta.url)))).receipt;
const sha=b=>createHash('sha256').update(b).digest('hex');
test('retained actual1024 worker outputs match every prior CPU pixel hash and main thread keeps advancing',()=>{
  assert.equal(packed.length,manifest.bytes);assert.equal(sha(packed),manifest.sha256);
  assert.match(r.scope,/NOT browser FPS/);assert.equal(r.protocol.atlasEdge,1024);assert.equal(r.protocol.tileEdge,512);
  for(const source of Object.values(r.sources))assert.equal(sha(Buffer.from(source.base64,'base64')),source.sha256);
  assert.equal(sha(Buffer.from(r.bundle.base64,'base64')),r.bundle.sha256);
  assert.equal(r.bundle.name,`planet-detail-worker.${r.bundle.sha256.slice(0,10)}.js`);
  assert.deepEqual(r.cases.map(x=>x.detailCount),[0,4,8]);
  for(const c of r.cases){
    assert.equal(c.raw.filter(x=>x.phase==='measurement').length,3);
    for(const run of c.raw){
      assert.equal(run.outputSha256,old.cases.find(x=>x.name===c.name).raw[0].outputSha256);
      assert.equal(run.terminations,1);assert.ok(Number.isInteger(run.heartbeats)&&run.heartbeats>0);
      assert.ok(Number.isFinite(run.submitMs)&&run.submitMs>=0);
      assert.ok(Number.isFinite(run.wallMs)&&run.wallMs>=run.submitMs);
    }
  }
});
