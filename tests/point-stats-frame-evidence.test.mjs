import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyPointStatsFrame} from '../tools/pack-point-stats-frame-evidence.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/point-stats-frame-ab-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'3b1cccc7395a8d2ba0e2730ae39dfd3455ffa351d5ae5c4e630c218b28d09b2b');
const zip=unzipSync(archive),index=JSON.parse(Buffer.from(zip['index.json']));
const read=async name=>{
  const entry=index.entries[name];assert.ok(entry,name);const bytes=Buffer.from(zip['blobs/'+entry.sha256]);
  assert.equal(bytes.length,entry.bytes);assert.equal(sha(bytes),entry.sha256);return bytes;
};

test('exact full-frame local statistics candidate fails the actual same-device cost gate',async()=>{
  const result=await verifyPointStatsFrame(read);
  assert.deepEqual(result,JSON.parse(Buffer.from(zip['summary.json'])));
  assert.equal(result.equalBuffers,112);assert.equal(result.usefulReduction,false);
  assert.ok(result.comparisons.every(row=>row.reduction<-.1));
});

test('candidate frame proof rejects altered actual data even with a freshly matching report pin',async()=>{
  const report=JSON.parse(await read('probe/report.json'));
  const key='resident-single-point-v3-local-statistics-0-9.bin';
  const altered=Buffer.from(await read('probe/'+key));altered[0]^=1;
  report.pins[key]={bytes:altered.length,sha256:sha(altered)};
  await assert.rejects(verifyPointStatsFrame(name=>name==='probe/report.json'
    ?Buffer.from(JSON.stringify(report)):name==='probe/'+key?altered:read(name)),/AssertionError/);
});

test('preserving canonical Solar recovers a small measured gain but not the two-case admission threshold',async()=>{
  const bytes=await readFile(new URL('../docs/evidence/point-stats-no-solar-frame-ab-20261110/qualification.zip',import.meta.url));
  assert.equal(sha(bytes),'779431c7324eae251f32c0f2732d083b548d7e40cbe0dcbe41b828819881d50f');
  const files=unzipSync(bytes),manifest=JSON.parse(Buffer.from(files['index.json']));
  const get=async name=>{
    const entry=manifest.entries[name];assert.ok(entry,name);const value=Buffer.from(files['blobs/'+entry.sha256]);
    assert.equal(value.length,entry.bytes);assert.equal(sha(value),entry.sha256);return value;
  };
  const result=await verifyPointStatsFrame(get);
  assert.deepEqual(result,JSON.parse(Buffer.from(files['summary.json'])));
  assert.equal(result.equalBuffers,112);assert.equal(result.usefulReduction,false);
  assert.ok(result.comparisons[0].reduction>.05);assert.ok(result.comparisons[1].reduction>.04);
  assert.ok(result.comparisons[1].reduction<.05);
});
