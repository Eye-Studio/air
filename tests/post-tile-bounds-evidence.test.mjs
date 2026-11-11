import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
test('tile fixture retains exact raw outputs without claiming a startup speedup',()=>{
  const root=new URL('../docs/evidence/post-tile-bounds-20261111/',import.meta.url);
  const compressed=readFileSync(new URL('capture.json.gz',root));
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
  assert.equal(sha(compressed),'2a8bd52a68d3160c46cc8d28751babb0b53e46ce8961548e7a33f4354c515343');
  assert.equal(compressed.length,manifest.bytes);assert.equal(sha(compressed),manifest.sha256);
  const archive=JSON.parse(gunzipSync(compressed)),files={};
  for(const[name,row]of Object.entries(archive.files)){
    const bytes=Buffer.from(row.base64,'base64');assert.equal(bytes.length,row.bytes);assert.equal(sha(bytes),row.sha256);files[name]=bytes;
  }
  const report=JSON.parse(files['probe/report.json']);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.cases.length,6);
  for(let i=0;i<6;i++)for(let target=0;target<4;target++)
    assert.ok(files[`probe/canonical-${i}-${target}.f16.bin`].equals(files[`probe/candidate-${i}-${target}.f16.bin`]));
  for(const r of report.compile){
    assert.equal(sha(files['probe/'+r.role+'.wgsl']),r.wgslSha256);
    assert.equal(sha(files['probe/'+r.role+'-factory.js']),r.sourceSha256);
    for(const p of r.pipelines)assert.ok(Number.isFinite(p.ms)&&p.ms>0);
  }
  assert.ok(files['probe/canonical-0-2.f16.bin'].some(b=>b!==0));
  assert.notEqual(report.compile[0].wgslSha256,report.compile[1].wgslSha256);
});
