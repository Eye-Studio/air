import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {verifyFullProCompileFailure,
  encodeFullProCompileFailure, decodeFullProCompileFailure} from '../tools/pack-full-pro-compile-failure.mjs';

const archive = fileURLToPath(new URL('../docs/evidence/full-pro-compile-failure-20261109/',import.meta.url));
const archiveIndex=JSON.parse(readFileSync(join(archive,'index.json')));
const archiveBlobs=new Map();
const archiveFiles=decodeFullProCompileFailure(archiveIndex,n=>{
  const bytes=readFileSync(join(archive,'blobs',n));archiveBlobs.set(n,bytes);return bytes;
});
function original() {
  return new Map(archiveFiles);
}
function reauthenticate(files) {
  // Bypass encode's semantics deliberately: rebuild every pin around corrupted raw bytes.
  const base = {index:structuredClone(archiveIndex),blobs:new Map(archiveBlobs)};
  base.index.pins = {};
  for (const [name,bytes] of files) {
    const hash = sha(bytes), file = hash+'.gz', stored=base.blobs.get(file)??gzipSync(bytes);
    base.blobs.set(file,stored);
    base.index.pins[name] = {file,bytes:bytes.length,sha256:hash,storedBytes:stored.length,storedSha256:sha(stored)};
  }
  return () => decodeFullProCompileFailure(base.index,n => base.blobs.get(n));
}
const sha = b => createHash('sha256').update(b).digest('hex');

test('raw failure semantics and lossless authenticated gzip preserve original bytes',() => {
  const files = original(), before = new Map([...files].map(([n,b]) => [n,sha(b)]));
  const result = verifyFullProCompileFailure(files);
  assert.equal(result.failedDeadline,true); assert.equal(result.frameDispatched,false);
  assert.deepEqual(result.compilerLogElapsedMs,{directPrepare:76556,atmosphere:25032,directLighting:54123,directSolarVisibility:36643});
  const {index,blobs} = encodeFullProCompileFailure(files);
  const decoded = decodeFullProCompileFailure(index,n => blobs.get(n));
  for (const [name,bytes] of decoded) assert.equal(sha(bytes),before.get(name));
});

test('raw and reauthenticated fake success/frame, deadline, stage and source corruptions reject',() => {
  const edits = [
    ...['report.json','timestamps.bin','baseline-scene.png','baseline-frame.bin'].map(n => f => f.set(n,Buffer.from('{}'))),
    f => f.set('failed-validation.json',Buffer.from('{"message":null,"errors":["Other deadline"]}')),
    ...['76556','25032','54123','36643'].map(ms => f => f.set('stdout.log',Buffer.from(f.get('stdout.log').toString().replace(ms,String(Number(ms)+1))))),
    f => f.set('compile-003-request.json',Buffer.from(f.get('compile-003-request.json').toString().replace('directMain','previewMain'))),
    f => f.set('compile-003.wgsl',Buffer.from(f.get('compile-003.wgsl').toString().replace('color = getPrimarySkyColorFromProMiss(rd);','color = vec3f(0.0);'))),
    f => f.set('source-tools__reconstructed-indirect-host-motion-gpu.mjs',Buffer.from('current probe instead of original')),
    f => f.set('progress.json',Buffer.from('{"phase":"dispatch","id":"compile-015"}')),
    f => f.set('compile-015-diagnostics.json',Buffer.from('[{"type":"error","message":"invalid shader"}]')),
    f => f.delete('compile-015-diagnostics.json'),
  ];
  for (const edit of edits) {
    const files = original(); edit(files);
    assert.throws(() => verifyFullProCompileFailure(files)); assert.throws(reauthenticate(files));
  }
});

test('unsafe names, oversized declarations and compressed/hash corruption reject',() => {
  const files = original(); files.set('../escape',Buffer.from('x'));
  assert.throws(() => verifyFullProCompileFailure(files));
  for (const edit of [p => {p.file='../escape.gz';}, p => {p.bytes=17*1024*1024;}, p => {p.sha256='0'.repeat(64);}]) {
    const {index,blobs} = encodeFullProCompileFailure(original()); edit(Object.values(index.pins)[0]);
    assert.throws(() => decodeFullProCompileFailure(index,n => blobs.get(n)));
  }
  const {index,blobs} = encodeFullProCompileFailure(original());
  const pin = Object.values(index.pins)[0], corrupt = Buffer.from(blobs.get(pin.file)); corrupt[0]^=1;
  assert.throws(() => decodeFullProCompileFailure(index,n => n===pin.file?corrupt:blobs.get(n)));
});
