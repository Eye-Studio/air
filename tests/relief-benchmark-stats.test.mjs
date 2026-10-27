import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkOrder, summarizeGpuSamples } from './relief-benchmark-stats.mjs';

test('GPU samples retain raw values, median, nearest-rank p95 and dispersion without mutation', () => {
  const samples = [900,100,200,400,300,600,500,800,700];
  const actual = summarizeGpuSamples(samples);
  assert.deepEqual(actual, { medianNs:500,p95Ns:900,minNs:100,maxNs:900,madNs:200,samplesNs:samples });
  assert.deepEqual(samples,[900,100,200,400,300,600,500,800,700]);
  actual.samplesNs[0]=1;assert.equal(samples[0],900);
});
test('rotating order balances each kernel across early/middle/late measurement slots', () => {
  const slots=Array.from({length:3},()=>[0,0,0]);
  for(let round=0;round<9;round++)benchmarkOrder(round).forEach((kernel,slot)=>slots[kernel][slot]++);
  assert.deepEqual(slots,[[3,3,3],[3,3,3],[3,3,3]]);
});
test('unmeasured, zero, invalid and unbounded samples are rejected', () => {
  for(const samples of [[],Array(8).fill(1),Array(65).fill(1),Array(9).fill(0),Array(9).fill(NaN),Array(9).fill(Infinity),Array(9).fill(-1)])
    assert.throws(()=>summarizeGpuSamples(samples),/finite positive/);
  for(const args of [[-1],[.5],[0,0],[0,9]])assert.throws(()=>benchmarkOrder(...args),/bounded/);
});
