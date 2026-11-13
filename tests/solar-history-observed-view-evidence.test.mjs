import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('observed-size solar replay preserves HDR gates and raw timing cohorts',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-observed-view-20261113/gpu.zip',import.meta.url)));
  const json=n=>JSON.parse(Buffer.from(files[n]));
  assert.equal(json('owner.json').passed,true);
  const r=json('solar-history-pair.json');
  assert.equal(r.observedView,true);assert.equal(r.normalClock,true);
  assert.equal(r.defaultActivated,false);assert.equal(r.performanceAccepted,false);
  assert.deepEqual(r.errors,[]);assert.deepEqual(r.diagnostics,[]);
  assert.equal(r.staticQualityPassed,true);assert.equal(r.movingQualityPassed,true);
  let reused=0;
  for(const c of r.cohorts){
    const times=c.gpu.map(s=>s.gpuFrameMs).sort((a,b)=>a-b);
    assert.equal(times.length,24);assert.equal(c.summary.medianMs,times[11]);
    assert.equal(c.summary.p95Ms,times[22]);
    for(const t of c.tokens){assert.deepEqual(t,{phase:11,reset:false,reuse:true});reused++;}
    const a=analyzeHdrPair({width:788,height:559,bytesPerRow:6400,
      baseline:files['solar-pair-0-canonical.hdr.bin'],candidate:files[c.image.name+'.hdr.bin']});
    assert.deepEqual(a,r.analyses[c.index].analysis);assert.equal(a.status,'PASS');
    assert.deepEqual(files[c.image.name+'.rgba'],files['solar-pair-0-canonical.rgba']);
  }
  assert.equal(reused,72);
  for(const m of r.moving){
    assert.deepEqual(m.token,{phase:0,reset:true,reuse:false});
    const a=analyzeHdrPair({width:788,height:559,bytesPerRow:6400,
      baseline:files[`solar-moving-${m.step}-canonical.hdr.bin`],candidate:files[`solar-moving-${m.step}-candidate.hdr.bin`]});
    assert.deepEqual(a,m.analysis);assert.equal(a.absolute.max,0);
  }
  const pose=json('postrun-coordinate-audit.json');
  assert.equal(pose.maxRayAngle,0);assert.equal(pose.cameraHeightResidual,0);
  assert.deepEqual(pose.bodyWorldResidual,[0,0,0]);
  assert.ok(Math.hypot(...pose.cameraWorldResidual)<.125);
});
