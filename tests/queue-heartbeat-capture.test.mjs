import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeQueueHeartbeats} from '../tools/helpers/queue-heartbeat-analysis.mjs';
import {evaluateFullBodyAerialCost} from '../tools/aerial-full-body-cost-evidence.mjs';

test('actual frame heartbeat retains delayed host timer witness without causal acceptance',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/aerial-queue-heartbeat-20261113/capture.zip',import.meta.url)));
  const json=name=>JSON.parse(Buffer.from(files[name]));
  assert.equal(json('owner.json').code,0);assert.equal(json('owner.json').deadlineExpired,false);
  const report=json('probe/aerial-rgb-cost.json'),analysis=analyzeQueueHeartbeats(report);
  assert.deepEqual(analysis,json('heartbeat-analysis.json'));
  assert.throws(()=>evaluateFullBodyAerialCost(report),/diagnostic/);
  const row=analysis.states.find(s=>s.name==='view-horizon').roles.canonical.topWaitFrames[0];
  assert.equal(row.cohortIndex,4);assert.equal(row.frameIndex,11);
  assert.ok(row.waitMs>200&&row.maximumGapMs>200&&row.gpuFrameMs<20);assert.equal(row.count,1);
  const actual=report.cohorts[row.cohortIndex].states.find(s=>s.name==='view-horizon').frames[row.frameIndex];
  assert.equal(row.maximumGapMs,actual.cpu.queueHeartbeat.maximumGapMs);
  const path='tools/helpers/queue-heartbeat.mjs';
  assert.equal(Buffer.from(files['probe/source-tools__helpers__queue-heartbeat.mjs']).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
