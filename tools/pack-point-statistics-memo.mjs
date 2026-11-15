import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { verifyMemoOutputs } from './point-statistics-memo-gpu.mjs';
import { buildMemoPairRecords, buildMemoRootRecords } from './helpers/point-statistics-memo-pair-fixture.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function verifyPointMemoEvidence(read) {
  const report=JSON.parse(Buffer.from(await read('probe/report.json')).toString('utf8'));
  const owner=JSON.parse(Buffer.from(await read('owner.json')).toString('utf8'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)) {
    assert.ok(!name.includes('/')&&!name.includes('\\')&&!name.includes('..'));
    const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const outputs={};
  for(const name of ['canonical','cached','instrumented','repeated','poisoned']) outputs[name]=Buffer.from(await read('probe/'+name+'.bin'));
  if(report.logicalVersion===4&&report.queryMode!=='roots')outputs.aliased=Buffer.from(await read('probe/aliased.bin'));
  const checked=verifyMemoOutputs(outputs,report.count,{queryMode:report.queryMode??'local'});
  for(const name of ['hits','misses','changed'])assert.equal(checked[name],report[name]);
  if(report.logicalVersion===4&&report.queryMode!=='roots')assert.equal(checked.aliasChanged,report.aliasChanged);
  if(report.queryMode==='roots')for(const name of ['positiveRoots','missedRoots'])assert.equal(checked[name],report[name]);
  const field=Buffer.from(await read('probe/logical.bin'));
  assert.equal(field.readFloatLE(0),report.logicalVersion??3);
  assert.equal((await read('probe/records.bin')).length,report.count*32);
  if(report.logicalVersion===4) {
    const packet=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.byteLength));
    const records=report.queryMode==='roots'?buildMemoRootRecords(packet):buildMemoPairRecords(packet);
    assert.deepEqual(Buffer.from(await read('probe/records.bin')),Buffer.from(records.buffer));
  }
  return {passed:true,count:report.count,...checked,scope:report.queryMode==='roots'
    ? 'Controlled global-relief scalar roots only; no full-body/frame/cost acceptance'
    : 'Local-query mechanism only; no full-root/frame/cost acceptance'};
}

const script=fileURLToPath(import.meta.url);
if(process.argv[1]&&resolve(process.argv[1])===script) {
  const [input,output]=process.argv.slice(2);assert.ok(input&&output);
  const root=resolve(input),files={};
  const read=async name=>{files[name]=new Uint8Array(await readFile(join(root,name)));return files[name];};
  const verified=await verifyPointMemoEvidence(read);
  for(const name of ['stdout.log','stderr.log'])await read(name);
  const archive=zipSync(files,{level:6});await writeFile(resolve(output),archive,{flag:'wx'});
  console.log(JSON.stringify({...verified,archiveBytes:archive.length,archiveSha256:sha(archive)}));
}
