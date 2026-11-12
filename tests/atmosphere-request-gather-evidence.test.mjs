import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-request-gather-frame-20261112/',import.meta.url);
const bytes=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(bytes(name));
const sha=value=>createHash('sha256').update(value).digest('hex');
test('actual full atmosphere gather preserves HDR and accounts every retained Sun request',()=>{
  const owner=json('owner.json'),report=json('report.json'),counts=json('request-gather-sun-0-horizon.json');
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);assert.equal(report.passed,true);
  assert.equal(report.adapter.device,'nvidia-geforce-rtx-3060-ti');
  assert.deepEqual([counts.admitted,counts.stored,counts.overflow],[174572,4096,170476]);
  assert.equal(counts.admitted,counts.stored+counts.overflow);assert.equal(counts.byteExact,true);
  const a=bytes('hdr-sun-0-horizon-canonical.bin'),b=bytes('hdr-sun-0-horizon-candidate.bin');
  assert.ok(a.equals(b));assert.equal(a.length,512*320*8);
  const hdr=json('hdr-sun-0-horizon.json');
  assert.equal(sha(a),hdr.raw.canonicalSha256);assert.equal(sha(b),hdr.raw.candidateSha256);
  assert.equal(sha(bytes('budget-canonical-atmosphere.wgsl')),hdr.metadata.canonicalSha256);
  const records=bytes('request-gather-sun-0-horizon.bin');assert.equal(records.length,4096*64);
  for(let i=0;i<4096;i++){
    const at=i*64;assert.ok(records.readUInt32LE(at+32)<512&&records.readUInt32LE(at+36)<320);
    assert.ok(records.readUInt32LE(at+40)<12);assert.equal(records.readUInt32LE(at+44),0x41514752);
    for(const lane of [0,4,8,16,20,24])assert.ok(Number.isFinite(records.readFloatLE(at+lane)));
  }
});
