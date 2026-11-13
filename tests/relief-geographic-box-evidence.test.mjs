import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createReliefGeographicBoxProducer} from '../engine/world/relief-geographic-boxes.mjs';

test('actual immutable v4 geographic boxes reproduce from retained field',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/relief-geographic-boxes-20261113/cpu.zip',import.meta.url)));
  const capture=JSON.parse(Buffer.from(files['result.json']));
  const old=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-observed-view-20261113/gpu.zip',import.meta.url)));
  const bytes=old['global-relief.bin'];assert.equal(bytes.length,capture.field.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),capture.field.sha256);
  const packet=new Float32Array(Uint8Array.from(bytes).buffer);
  const result=createReliefGeographicBoxProducer(packet,capture.geometry).build(capture.domain);
  assert.deepEqual(result,capture.result);assert.equal(result.boxes.length,64);
  assert.equal(Math.max(...result.boxes.map(b=>b.height[1])),422.72332763671875);
  assert.equal(capture.globalMaximum,6258.6552734375);
  assert.equal(result.sourceCoverageCertified,false);assert.equal(result.gpuCertified,false);
});
