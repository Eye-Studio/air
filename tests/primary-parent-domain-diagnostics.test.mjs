import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {classifyParentDirectionInterval,analyzeArchivedParentDomains} from '../tools/primary-parent-domain-diagnostics.mjs';

test('interval categories distinguish exact zero, FTZ possibility and normal-range straddling without physical claims',()=>{
  const n=2**-126,t=2**-149;
  for(const [min,max,kind] of [[0,0,'exact-zero-enclosure'],[-t,t,'zero-straddling-subnormal'],
    [0,t,'zero-touching-subnormal'],[-t,0,'zero-touching-subnormal'],[-1,1,'zero-straddling-normal-range'],
    [-n,n,'zero-straddling-normal-range'],[0,1,'zero-touching-normal-range'],
    [t,n,'same-sign-possible-ftz'],[-n,-t,'same-sign-possible-ftz'],
    [n,1,'fixed-normal-sign'],[-1,-n,'fixed-normal-sign']])
    assert.equal(classifyParentDirectionInterval({min,max}),kind);
  for(const bad of [undefined,{min:NaN,max:1},{min:0,max:Infinity},{min:2,max:1}])
    assert.throws(()=>classifyParentDirectionInterval(bad));
});

test('existing GPU ray archive CPU replay identifies fixedX enclosure straddling without changing one classification',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/primary-parent-domain-diagnostics-20261116.zip',import.meta.url));
  assert.equal(bytes.length,21299);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'de25b33322b3f5bfd615351849a4e0abd1aca100f036c0b0b8f2e26340bb0d7e');
  const files=unzipSync(bytes),report=JSON.parse(Buffer.from(files['report.json']));
  assert.deepEqual(analyzeArchivedParentDomains(),report);
  assert.equal(report.rows.length,19);assert.equal(report.queryCount,152);
  assert.deepEqual(report.counts,{'zero-straddling-normal-range':152});
  assert.deepEqual(report.axisCounts,{fixedX:152});
  assert.equal(report.gpuExecuted,false);assert.equal(report.fieldCertified,false);assert.equal(report.fpsAccepted,false);
  assert.equal(report.classificationUnchanged,true);
  let observed=0;
  for(const row of report.rows){
    assert.equal(row.classification.status,'unknown');assert.equal(row.classification.positivePrefix,null);
    assert.equal(row.classification.queries,8);assert.equal(row.queries.length,8);
    for(const q of row.queries){
      const d=q.parentDiagnostic;assert.deepEqual(d.failedAxes,['fixedX']);assert.equal(d.directionBounds.length,3);
      assert.equal(q.status,'unknown');assert.equal(q.axes.length,1);
      assert.equal(q.axes[0].axis,'fixedX');assert.equal(q.axes[0].kind,'zero-straddling-normal-range');
      assert.deepEqual(q.axes[0].interval,d.directionBounds[0]);
      assert.ok(d.directionBounds[0].min<0&&d.directionBounds[0].max>0);
      assert.ok(d.directionBounds[1].min>0&&d.directionBounds[2].min>=.5);
      assert.ok(d.directionBounds[0].max>2**-126);observed++;
    }
  }
  assert.equal(observed,152);
});
