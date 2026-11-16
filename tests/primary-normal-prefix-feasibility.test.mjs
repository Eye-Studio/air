import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzePrimaryNormalPrefixes} from '../tools/primary-normal-prefix-feasibility.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

test('one canonical CPU field query per source-derived proposal advances beyond archived conservative reach',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/primary-normal-prefix-feasibility-20261116-v2.zip',import.meta.url));
  assert.equal(bytes.length,6286);
  assert.equal(sha(bytes),'f50982f9c033b20d63f06f7219257ecc89d7a4ddfe3b46db56c0a1445f5dd721');
  const files=unzipSync(bytes),report=JSON.parse(Buffer.from(files['report.json']));
  assert.deepEqual(analyzePrimaryNormalPrefixes(),report);
  assert.equal(report.rows.length,19);assert.equal(report.prefixQueries,19);
  assert.equal(report.baselineReplayQueries,152);assert.equal(report.totalFieldQueries,171);
  assert.equal(report.proposalCoordinateEvaluations,19);
  assert.equal(report.positive,19);assert.equal(report.longer,19);
  assert.equal(report.sourcePolicy,'unchanged-canonical-angles/full-height-mixing');
  for(const field of ['gpuExecuted','gpuFieldCertified','visibilityAccepted','ordinaryAccepted','fpsAccepted'])assert.equal(report[field],false);
  const scalarBytes=readFileSync(new URL('../docs/evidence/primary-prefix-20261116.zip',import.meta.url));
  assert.equal(sha(scalarBytes),'46dde331354198773e7d2766869fe9f5c2f3d009ed5cb2d25636474874541f6f');
  const scalarFiles=unzipSync(scalarBytes),raw=Buffer.from(scalarFiles['probe/output.bin']);
  assert.equal(raw.length,19*16);
  for(const [i,row] of report.rows.entries()){
    assert.equal(row.proposal.status,'proposed');assert.equal(row.proposal.axis,'x');
    assert.equal(row.proposal.clearanceCertified,false);assert.equal(row.proposal.gpuCertified,false);
    assert.equal(row.span,row.proposal.t1-row.proposal.t0);
    assert.ok(Math.abs(row.span-row.proposal.crossingSpan*.5)<1e-10);
    assert.equal(row.baselineConservativeReach,raw.readFloatLE(i*16+8));
    assert.ok(row.span>row.baselineConservativeReach);assert.ok(row.span>59&&row.span<334);
    assert.equal(row.bound.status,'bounded');assert.ok(row.bound.field.min>60);
    assert.equal(row.bound.gpuCertified,false);assert.ok(row.bound.nodesVisited>=230);
    assert.equal(row.positiveInCpuModel,true);assert.equal(row.longerThanConservativeReach,true);
  }
});
