import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {validateNearGroundCamera} from './rocket-near-ground-evidence.mjs';
import {validateRocketViewSweep} from './rocket-rhi-view-evidence.mjs';
import {rocketSunElevationSweep} from './helpers/rocket-sun-elevation-sweep.mjs';
import {rocketViewSweep} from './helpers/rocket-view-sweep.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

export function validateRocketSunElevationCapture({owner,fixture,settings,prepared,baseline,report,images},{budgeted=false}={}){
  if(budgeted)assert.equal(settings.atmosphereQueryBudget,1e-4);
  else assert.equal(settings.atmosphereQueryBudget,undefined,'Bounded-query source needs separate HDR/cost acceptance');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(settings.sunElevationSweep,true);
  validateNearGroundCamera(fixture,settings);
  assert.equal(prepared.core.state,'ready');assert.equal(prepared.reflection.base,'ready');
  assert.equal(prepared.reliefSource.current,'point-pair-v3-v4');assert.equal(prepared.reliefSource.error,null);
  const sun=settings.frame.sunDir,up=settings.mission.forward;
  assert.ok(sun.x*up[0]+sun.y*up[1]+sun.z*up[2]>.999999,'Baseline Sun must remain zenith');
  const base=validateRocketViewSweep(baseline,images,settings);
  assert.equal(report.schema,1);assert.equal(report.warmFrames,4);assert.equal(report.measuredFrames,16);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  const [x,y,z]=settings.mission.forward,views=rocketViewSweep(settings.view,{x,y,z});
  const expected=rocketSunElevationSweep(settings).flatMap(s=>views.map(v=>({...s,...v})));
  assert.equal(report.states.length,expected.length);
  const result=report.states.map((s,i)=>{
    const e=expected[i];
    for(const k of ['name','pitch','elevation','sunDir','view'])assert.deepEqual(s[k],e[k],k);
    assert.equal(s.gpu.length,20);assert.equal(s.cpu.length,16);assert.equal(s.counters.length,16);
    const measured=s.gpu.slice(4),passes=Object.keys(base.states[0].passes);
    for(const g of s.gpu){
      assert.ok(Number.isFinite(g.gpuFrameMs)&&g.gpuFrameMs>=0);assert.equal(g.gpuPassTruncated,false);
      for(const p of passes)assert.ok(Number.isFinite(g.gpuPassMs[p])&&g.gpuPassMs[p]>=0,p);
    }
    for(const c of s.counters){assert.equal(c.buffers,0);assert.equal(c.textures,0);assert.equal(c.writeTextureCalls,0);}
    assert.equal(s.image.name,'sun-'+s.elevation+'-'+s.name);
    const bytes=images[s.image.name];assert.equal(bytes.length,1024*640*4);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),s.image.sha256);
    return {elevation:s.elevation,name:s.name,gpu:summarizeMs(measured.map(g=>g.gpuFrameMs)),
      passes:Object.fromEntries(passes.map(p=>[p,summarizeMs(measured.map(g=>g.gpuPassMs[p]))])),
      cpuSubmit:summarizeMs(s.cpu.map(c=>c.submitMs))};
  });
  for(const v of views){
    const names=report.states.filter(s=>s.name===v.name).map(s=>s.image.sha256);
    assert.ok(new Set(names).size>1,'Solar change must reach the final image');
  }
  return {baseline:base.states,states:result,
    limits:'Sequential frozen real-data RHI solar attribution at512x320. No candidate speedup, browser FPS, streaming, dynamic exposure or astronaut qualification.'};
}

export async function readRocketSunElevationCapture(directory,options){
  const root=resolve(directory),json=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
  const [owner,fixture,settings,prepared,baseline,report]=await Promise.all(['owner.json','probe/fixture.json',
    'probe/input-settings.json','probe/prepared-status.json','probe/view-sweep.json','probe/sun-sweep.json'].map(json)),images={};
  assert.equal((await readFile(resolve(root,'probe/global-relief.bin'))).readFloatLE(0),4);
  const final=await json('probe/final-progress.json');assert.deepEqual(final.errors,[]);assert.deepEqual(final.diagnostics,[]);
  for(const s of [...baseline.states,...report.states])images[s.image.name]=await readFile(resolve(root,'probe',s.image.name+'.rgba'));
  return validateRocketSunElevationCapture({owner,fixture,settings,prepared,baseline,report,images},options);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,3);console.log(JSON.stringify(await readRocketSunElevationCapture(process.argv[2]),null,2));
}
