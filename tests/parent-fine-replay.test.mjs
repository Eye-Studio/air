import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildParentFineReplay} from '../tools/parent-fine-replay.mjs';
import {assertParentFineReliefPacket} from '../engine/terrain/parent-fine-capability.mjs';

const bytes=new Uint8Array(gunzipSync(readFileSync(new URL('./../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz',import.meta.url))));
test('parent-only replay derives exact parent payload while retaining full recorded uniform/terrain/direction bytes',async()=>{
  const decoded=await unpackSolarWitness(bytes),replay=await buildParentFineReplay(decoded);
  const full=new Float32Array(decoded.sections.relief.slice().buffer),p=new Float32Array(replay.relief.buffer);
  const d=full[15];assert.equal(p.length,d);assertParentFineReliefPacket(p);
  for(let i=0;i<d;i++)assert.equal(p[i],i===0?1:i===6?full[d+3]:i===15?0:full[i],`parent float ${i}`);
  assert.deepEqual(replay.uniform,decoded.sections.uniform);assert.deepEqual(replay.terrain,decoded.sections.terrain);
  assert.deepEqual(replay.directions.subarray(0,12),decoded.sections['baseline-record'].subarray(224,236));
  assert.equal(replay.count,83);assert.equal(replay.directions.byteLength,83*16);
  assert.match(replay.candidate,/parentFineReliefSource/);assert.doesNotMatch(replay.reference,/parentFineReliefSource/);
  assert.doesNotMatch(replay.candidate,/fn globalReliefPoint|fn globalReliefCamera/);
  assert.match(replay.metadata.scope,/Derived.*controlled directions/);
});

test('parent-only replay rejects a packet without the required single-point parent context',async()=>{
  const decoded=await unpackSolarWitness(bytes);
  // Integrity rejection must happen before any resource rewrite or output IO.
  decoded.sections.relief[0]^=1;
  await assert.rejects(buildParentFineReplay(decoded),/integrity/);
});
