import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {checkReliefResident} from '../tools/check-relief-resident.mjs';
const bytes=readFileSync(new URL('../docs/evidence/relief-resident-telemetry-20261112.json.gz',import.meta.url));
const archive=JSON.parse(gunzipSync(bytes)),original=JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/relief-explicit-latitude-20261112.json.gz',import.meta.url))));
const read=n=>Buffer.from(archive.files[n],'base64'),reference=n=>Buffer.from(original.files[n],'base64');
test('thirty actual resident replays retain every recorded query byte and raw GPU time',()=>{
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'bd4a2b5236805abca0d252bd096ff2460887c05da4c80f68d6bc9af07206545e');
  const result=checkReliefResident(read,reference);assert.equal(result.samples,30);assert.equal(result.queries,12077);assert.equal(result.dispatches,70);
});
test('late output corruption and forged GPU duration cannot reuse acceptance',()=>{
  for(const name of ['work-29.bin','ticks-29.bin']){const changed=read(name);changed[0]^=1;assert.throws(()=>checkReliefResident(n=>n===name?changed:read(n),reference));}
});
