import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
import {rocketViewSweep} from './helpers/rocket-view-sweep.mjs';

const sequence=[false,true,true,false,false,true],names=['ground','horizon','sky'];
const passes=['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport','pro-atmosphere',
  'rigid-pro-surface','pro-output','post-pass-0','beginRenderPass'];
const hash=b=>createHash('sha256').update(b).digest('hex');
const finite=v=>assert.ok(Number.isFinite(v)&&v>=0,'Finite nonnegative timing');
const ratio=(a,b)=>b===0?(a===0?1:null):a/b;
/** Supplied raw-data verification only; execution/source authenticity is a separate gate. */
export function validatePrimaryPairedEvidence(report,images,settings){
  assert.equal(report.schema,1);assert.deepEqual(report.sequence,sequence);assert.equal(report.cohorts.length,6);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  assert.notEqual(settings.traceCounters,true);assert.equal(settings.primaryPaired,true);
  const [x,y,z]=settings.mission.forward,views=rocketViewSweep(settings.view,{x,y,z});
  const raw=Object.fromEntries(['baseline','candidate'].map(v=>[v,Object.fromEntries(names.map(n=>[n,[]]))]));
  const reference={baseline:{},candidate:{}};
  for(const [i,c]of report.cohorts.entries()){
    assert.equal(c.index,i);assert.equal(c.primaryParentDirectionalBounds,sequence[i]);assert.equal(c.states.length,3);
    assert.equal(c.ready.core.state,'ready');assert.equal(c.ready.reflection.base,'ready');
    assert.equal(c.ready.reflection.baseError,null);assert.equal(c.ready.gpuTiming.available,true);
    const variant=sequence[i]?'candidate':'baseline';
    for(const [j,s]of c.states.entries()){
      assert.equal(s.name,names[j]);assert.deepEqual(s.view,views[j].view);
      assert.equal(s.gpu.length,40);assert.equal(s.cpu.length,28);assert.equal(s.counters.length,28);
      for(const g of s.gpu){finite(g.gpuFrameMs);assert.equal(g.gpuPassTruncated,false);for(const p of passes)finite(g.gpuPassMs[p]);}
      for(const cpu of s.cpu){finite(cpu.submitMs);finite(cpu.fencedMs);}
      for(const counts of s.counters){assert.equal(counts.buffers,0);assert.equal(counts.textures,0);assert.equal(counts.writeTextureCalls,0);}
      assert.equal(s.image.name,`primary-pair-${i}-${s.name}`);
      const bytes=images[s.image.name];assert.equal(bytes.length,1024*640*4);assert.equal(hash(bytes),s.image.sha256);
      let energy=0;for(let k=0;k<bytes.length;k+=4)energy+=bytes[k]+bytes[k+1]+bytes[k+2];assert.ok(energy>1024*640);
      if(reference[variant][s.name])assert.ok(reference[variant][s.name].equals(bytes),'Repeated variant/view stability');
      else reference[variant][s.name]=bytes;
      raw[variant][s.name].push(...s.gpu.slice(12));
    }
  }
  const variants=Object.fromEntries(Object.entries(raw).map(([v,states])=>[v,Object.fromEntries(Object.entries(states).map(([n,gpu])=>[n,{
    measuredFrames:gpu.length,gpu:summarizeMs(gpu.map(g=>g.gpuFrameMs)),
    passes:Object.fromEntries(passes.map(p=>[p,summarizeMs(gpu.map(g=>g.gpuPassMs[p]))]))}]))]));
  const differences={},ratios={};
  for(const name of names){
    const a=reference.baseline[name],b=reference.candidate[name];let changed=0,maxDelta=0;
    for(let i=0;i<a.length;i+=4){if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2])changed++;
      for(let c=0;c<4;c++)maxDelta=Math.max(maxDelta,Math.abs(a[i+c]-b[i+c]));}
    differences[name]={changedPixels:changed,maxDelta};
    ratios[name]={median:ratio(variants.candidate[name].gpu.medianMs,variants.baseline[name].gpu.medianMs),
      p95:ratio(variants.candidate[name].gpu.p95Ms,variants.baseline[name].gpu.p95Ms)};
  }
  const atMost=(x,max)=>x!==null&&x<=max;
  const gates={imageParity:names.every(n=>differences[n].changedPixels===0&&differences[n].maxDelta===0),
    horizonGain:atMost(ratios.horizon.median,.95)&&atMost(ratios.horizon.p95,1),
    otherViewsNonregression:['ground','sky'].every(n=>atMost(ratios[n].median,1.05)&&atMost(ratios[n].p95,1.05))};
  return {variants,ratios,differences,gates,passed:Object.values(gates).every(Boolean),
    limits:'Same-device ABBAAB frozen actual-RHI protocol,84measured frames per variant/view; not ordinary browser FPS, native/Metal, cold-cache or all-terrain acceptance.'};
}
