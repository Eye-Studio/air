import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const zip=readFileSync(new URL('../docs/evidence/seeded-terrain-observer-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'d5b33f4da121e61c9023569267b8c68b2c5f2aa40e577b90e528a464a9820480');
const files=unzipSync(zip),json=n=>JSON.parse(Buffer.from(files[n]));
test('initial full-RHI attempt is a terminal observer failure, not successful cohorts or timeout',()=>{
  const owner=json('owner.json');assert.equal(owner.code,1);assert.equal(owner.passed,false);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  assert.equal(json('prepared-status.json').core.state,'ready');
  assert.equal(json('prepared-status.json').reflection.base,'ready');
  assert.match(Buffer.from(files['stderr.log']).toString(),/Actual scene material bind group has not been captured/);
});

test('VM-realm rejection retains only a canonical image and cannot qualify candidate rendering',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/seeded-terrain-vm-boundary-20261115.zip',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'1aa247f0bf31a21acd1d8b4f1647bbd8ac6ac8d3d492708959e7a0b243f7813b');
  const archive=unzipSync(bytes),owner=JSON.parse(Buffer.from(archive['owner.json']));
  assert.equal(owner.code,1);assert.equal(owner.passed,false);assert.equal(owner.deadlineExpired,false);
  assert.match(JSON.parse(Buffer.from(archive['frame-failure.json'])).message,/Real framegraph must consume seed surface/);
  assert.equal(Buffer.from(archive['seeded-cohort-0.png']).readUInt32BE(0),0x89504e47);
});

test('marshalling alone did not bypass the game-frame/seed-DTO mismatch',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/seeded-terrain-dto-boundary-20261115.zip',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'4c03d17fb6fd310e707a2858da5b8c3688ae8a05f901c843499554d3a6fb0077');
  const archive=unzipSync(bytes),owner=JSON.parse(Buffer.from(archive['owner.json']));
  assert.equal(owner.code,1);assert.equal(owner.passed,false);assert.equal(owner.deadlineExpired,false);
  assert.match(JSON.parse(Buffer.from(archive['frame-failure.json'])).message,/Real framegraph must consume seed surface/);
});
