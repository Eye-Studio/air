import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {measureSolarUpperGridTightness} from '../tools/solar-upper-grid-tightness.mjs';

test('actual v4 adaptive tightness is replayable but remains uncertified',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-upper-grid-tightness-20261113/cpu.zip',import.meta.url)));
  const captured=JSON.parse(Buffer.from(files['result.json']));
  const old=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-observed-view-20261113/gpu.zip',import.meta.url)));
  const actual=measureSolarUpperGridTightness(old['global-relief.bin']);
  const withoutTimes=r=>({...r,variants:r.variants.map(({preparedMs,boxMs,gridMs,...v})=>v)});
  assert.deepEqual(withoutTimes(actual),withoutTimes(captured));
  assert.equal(actual.sourceCoverageCertified,false);assert.equal(actual.gpuCertified,false);
  const coarse=actual.variants[0],adaptive=actual.variants[2];
  assert.equal(coarse.counts.find(c=>c.height===400).clear,0);
  assert.equal(adaptive.counts.find(c=>c.height===400).clear,25);
  assert.equal(adaptive.counts.find(c=>c.height===450).clear,25);
  assert.equal(adaptive.counts.find(c=>c.height===350).clear,0);
  assert.equal(adaptive.counts.find(c=>c.height===375).clear,0);
  assert.ok(adaptive.visits<=4194304);assert.ok(adaptive.boxes<=4096);
});
