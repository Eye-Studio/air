import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
import {rocketViewSweep} from './helpers/rocket-view-sweep.mjs';

const passes=['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport',
  'pro-atmosphere','rigid-pro-surface','pro-output','post-pass-0','beginRenderPass'];
const finite=v=>assert.ok(Number.isFinite(v)&&v>=0,'Finite nonnegative timing');
export function validateRocketViewSweep(report,images,settings){
  assert.notEqual(settings.traceCounters,true,'Instrumented counters do not qualify view performance');
  assert.notEqual(settings.primaryTailTimings,true,'Split tail diagnostics do not qualify ordinary view performance');
  assert.equal(report.schema,1);assert.equal(report.states.length,3);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  const [x,y,z]=settings.mission.forward,expected=rocketViewSweep(settings.view,{x,y,z});
  const result=[];
  for(let i=0;i<3;i++){
    const s=report.states[i],e=expected[i];
    assert.equal(s.name,e.name);assert.equal(s.pitch,e.pitch);assert.deepEqual(s.view,e.view);
    assert.equal(s.gpu.length,40);assert.equal(s.cpu.length,28);assert.equal(s.counters.length,28);
    for(const g of s.gpu){finite(g.gpuFrameMs);assert.equal(g.gpuPassTruncated,false);
      for(const pass of passes)finite(g.gpuPassMs[pass]);}
    for(const c of s.cpu){finite(c.submitMs);finite(c.fencedMs);}
    for(const c of s.counters){assert.equal(c.buffers,0);assert.equal(c.textures,0);assert.equal(c.writeTextureCalls,0);
      assert.ok(Number.isSafeInteger(c.writeBufferBytes)&&c.writeBufferBytes>=0);}
    const bytes=images[s.image.name];assert.equal(s.image.name,'view-'+s.name);
    assert.equal(bytes.length,1024*640*4);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),s.image.sha256);
    let energy=0;for(let p=0;p<bytes.length;p+=4)energy+=bytes[p]+bytes[p+1]+bytes[p+2];
    assert.ok(energy>1024*640,'Nonblack direction witness');
    const measured=s.gpu.slice(12);
    result.push({name:s.name,gpu:summarizeMs(measured.map(g=>g.gpuFrameMs)),
      passes:Object.fromEntries(passes.map(pass=>[pass,summarizeMs(measured.map(g=>g.gpuPassMs[pass]))])),
      cpuSubmit:summarizeMs(s.cpu.map(c=>c.submitMs))});
  }
  for(let i=1;i<3;i++){
    const a=images['view-'+report.states[0].name],b=images['view-'+report.states[i].name];let changed=0;
    for(let p=0;p<a.length;p+=4)if(a[p]!==b[p]||a[p+1]!==b[p+1]||a[p+2]!==b[p+2])changed++;
    assert.ok(changed>1000,'Distinct real camera output');
  }
  return {states:result,limits:'Three sequential frozen production-RHI views at512x320/display1024x640; no live streaming, ordinary browser FPS, cold-cache or other settings acceptance.'};
}
