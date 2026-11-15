import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildSeededPrimaryFixture,checkSeededPrimary} from '../tools/helpers/seeded-primary-fixture.mjs';
const zip=readFileSync(new URL('../docs/evidence/seeded-primary-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'288394169958d12bc5abb3b11300a078452b254e9bf89f6a239e2d184af296ec');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n)),f=await buildSeededPrimaryFixture();
test('actual covered object-stage source and primitive buffers rebuild exactly',()=>{
  const owner=json('owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  assert.deepEqual(json('probe/diagnostics.json'),[]);assert.deepEqual(json('probe/report.json').errors,[]);
  assert.equal(read('probe/source.wgsl').toString(),f.source);
  for(const n of ['uniforms','spheres','boxes'])assert.ok(read('probe/'+n+'.bin').equals(Buffer.from(f[n].buffer)));
  assert.ok(f.declarations.every(d=>d.name!=='globalRelief'));assert.ok(f.declarations.some(d=>d.name==='characterTris'));
});
test('raw GPU output preserves foreground, terrain fallback candidate and exact object tie precedence',()=>{
  const actual=checkSeededPrimary(f,read('probe/actual.bin')),report=json('probe/report.json');
  for(const[k,v]of Object.entries(actual))assert.deepEqual(v,report[k]);
  assert.equal(actual.equalDepthObjectsWin,true);assert.equal(actual.unresolvedCases,10);assert.equal(actual.ordinaryAccepted,false);
});
test('forged tie material, invalid-seed resolution and overwritten tail cannot pass',()=>{
  const bytes=read('probe/actual.bin'),tie=Buffer.from(bytes);tie.writeFloatLE(1,14*16+4);assert.throws(()=>checkSeededPrimary(f,tie));
  const invalid=Buffer.from(bytes);invalid.writeFloatLE(1,5*16+12);assert.throws(()=>checkSeededPrimary(f,invalid));
  const tail=Buffer.from(bytes);tail.writeUInt32LE(0,f.count*16);assert.throws(()=>checkSeededPrimary(f,tail));
});
const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('actual object-stage GPU module compiles in native Naga',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:read('probe/source.wgsl'),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr||r.stdout);
});
