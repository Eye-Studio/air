import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

/** Independent acceptance of raw RHI output, not the harness's passed flag. */
export function verifyRocketRhiEvidence({owner,report,prepared,timings,witness,stderr},images){
  assert.notEqual(report.traceCounters,true,'Instrumented terrain counters do not qualify performance');
  assert.notEqual(report.primaryTailTimings,true,'Split tail diagnostics do not qualify ordinary performance');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(prepared.core.state,'ready');assert.equal(prepared.reflection.base,'ready');
  assert.equal(prepared.gpuTiming.available,true);assert.deepEqual(timings.errors,[]);
  assert.deepEqual(timings.diagnostics,[]);assert.deepEqual(witness.errors,[]);assert.deepEqual(witness.diagnostics,[]);
  assert.doesNotMatch(stderr,/failed to load|uncaptured error|device lost|Error:/i,'Fallback assets and GPU errors invalidate a profile');
  assert.equal(timings.cpu.length,28);assert.equal(timings.counters.length,28);
  assert.equal(timings.gpu.length,40,'The timings file is saved before the two image controls');
  const required=['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport',
    'pro-atmosphere','rigid-pro-surface','pro-output','post-pass-0','beginRenderPass'];
  for(const sample of timings.gpu){assert.equal(sample.gpuPassTruncated,false);
    assert.ok(Number.isFinite(sample.gpuFrameMs)&&sample.gpuFrameMs>=0);
    for(const key of required)
      assert.ok(Number.isFinite(sample.gpuPassMs[key])&&sample.gpuPassMs[key]>=0,key);
  }
  for(const c of timings.counters){assert.equal(c.buffers,0);assert.equal(c.textures,0);assert.equal(c.writeTextureCalls,0);}
  for(const [name,bytes]of Object.entries(images)){
    const entry=witness.images.find(x=>x.name===name);assert.ok(entry);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);
  }
  const on=images['rigid-on'],off=images['rigid-off'];
  assert.equal(on.length,1024*640*4);assert.equal(off.length,on.length);
  let changed=0,energy=0;
  for(let i=0;i<on.length;i+=4){energy+=on[i]+on[i+1]+on[i+2];if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])changed++;}
  assert.equal(witness.changed,changed);assert.equal(witness.energy,energy);
  assert.ok(changed>100);assert.ok(energy>1024*640);
  // The original report summary includes the two later omission captures.
  // Use only the resident measurement cohort, not that aggregate.
  const measured=timings.gpu.slice(12,40);
  return {passed:true,measuredFrames:28,changedPixels:changed,
    gpu:summarizeMs(measured.map(x=>x.gpuFrameMs)),
    passes:Object.fromEntries(required.map(k=>[k,summarizeMs(measured.map(x=>x.gpuPassMs[k]))])),
    cpuSubmit:summarizeMs(timings.cpu.map(x=>x.submitMs)),
    fenced:summarizeMs(timings.cpu.map(x=>x.fencedMs)),
    uploadBytesPerMeasuredFrame:[...new Set(timings.counters.map(x=>x.writeBufferBytes))],
    scope:report.scope,
    limits:'Ordered fenced diagnostic loop, fixed 512x320 target/1024x640 display, not browser RAF or user settings; no live streaming; native codec resize is not browser-pixel equivalence.'};
}
