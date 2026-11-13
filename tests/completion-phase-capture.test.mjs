import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeCompletionPhases} from '../tools/helpers/completion-phase-analysis.mjs';
import {evaluateFullBodyAerialCost} from '../tools/aerial-full-body-cost-evidence.mjs';

test('actual phase capture localizes long host waits without granting cost acceptance',()=>{
  const archive=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/capture.zip',import.meta.url)));
  const files=archive('aerial-completion-phases-20261113'),previous=archive('aerial-full-body-cost-20261113');
  const json=(name,source=files)=>JSON.parse(Buffer.from(source[name]));
  assert.equal(json('owner.json').code,0);assert.equal(json('owner.json').deadlineExpired,false);
  const report=json('probe/aerial-rgb-cost.json'),analysis=analyzeCompletionPhases(report);
  assert.deepEqual(analysis,json('phase-analysis.json'));
  assert.equal(analysis.costAccepted,false);assert.throws(()=>evaluateFullBodyAerialCost(report),/diagnostic/);
  const sources=source=>json('probe/source-provenance.json',source).files.map(r=>[r.relativePath,r.sha256]);
  assert.deepEqual(sources(files),sources(previous),'same selected runtime sources');
  const witness=analysis.states.find(s=>s.name==='view-ground').roles.candidate.topFencedFrames[0];
  assert.ok(witness.gpuFrameMs<10&&witness.completionPhases.queueWaitMs>100);
  assert.ok(witness.completionPhases.eventLoopYieldMs<2);
  const actual=report.cohorts[witness.cohortIndex].states.find(s=>s.name==='view-ground').frames[witness.frameIndex];
  assert.equal(actual.cpu.fencedMs,witness.fencedMs);
  const path='tools/helpers/frame-completion-phases.mjs';
  assert.equal(Buffer.from(files['probe/source-tools__helpers__frame-completion-phases.mjs']).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
