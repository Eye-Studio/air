import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {rocketViewSweep} from '../tools/helpers/rocket-view-sweep.mjs';
import {validateRocketCameraPaired} from '../tools/rocket-camera-paired-evidence.mjs';

const passes=['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport',
  'pro-atmosphere','rigid-pro-surface','pro-output','post-pass-0','beginRenderPass'];
function fixture(){
  const settings={cameraResidency:true,cameraPaired:true,mission:{forward:[0,1,0]},view:{
    camForward:{x:0,y:0,z:-1},camRight:{x:-1,y:0,z:0},camUp:{x:0,y:1,z:0},width:512,height:320}};
  const views=rocketViewSweep(settings.view,{x:0,y:1,z:0});
  const cases=views.flatMap(view=>['lit','idle'].map(light=>({name:view.name+'-'+light,view:view.view,light})));
  const bytes=new Map(cases.map(item=>{
    const value=Buffer.alloc(1024*640*4,20);
    if(item.name==='ground-lit')for(let p=0;p<101*4;p+=4)value[p]=40;
    return[item.name,value];
  })),images={};
  const sequence=[false,true,true,false,false,true];
  const report={schema:2,cameraResidency:true,sequence,errors:[],diagnostics:[],cohorts:sequence.map((localShadowQueries,index)=>({
    index,localShadowQueries,ready:{core:{state:'ready',error:null},reflection:{base:'ready',baseError:null},
      gpuTiming:{available:true},reliefSource:{current:'point-pair-v3-v4',requested:null,state:'unrequested',waitingFor:null,error:null}},
    states:cases.map(item=>{
      const imageName=`paired-${index}-${item.name}`,data=bytes.get(item.name);images[imageName]=data;
      return{name:item.name,view:item.view,frame:{shadowMode:0,headlampIntensity:item.light==='lit'?25:0,lineCount:0},
        image:{name:imageName,sha256:createHash('sha256').update(data).digest('hex')},
        gpu:Array.from({length:40},(_,i)=>({gpuFrameMs:i<12?999:10,gpuPassTruncated:false,
          gpuPassMs:Object.fromEntries(passes.map(pass=>[pass,1]))})),
        cpu:Array.from({length:28},()=>({submitMs:1,fencedMs:2})),
        counters:Array.from({length:28},()=>({buffers:0,textures:0,writeTextureCalls:0,writeBufferBytes:64}))};
    }),
  }))};
  return{report,images,settings};
}
const run=f=>validateRocketCameraPaired(f.report,f.images,f.settings);

test('six-state protocol excludes warmup and preserves a sky view without an artificial headlamp witness',()=>{
  const f=fixture(),r=run(f);assert.equal(r.gates.performanceWithinFivePercent,true);
  assert.equal(r.changedPixels,101);assert.equal(Object.keys(r.states).length,6);
  for(const state of Object.values(r.states)){
    assert.equal(state.baseline.gpu.calls,84);assert.equal(state.candidate.gpu.calls,84);
    assert.equal(state.candidate.gpu.medianMs,10);assert.equal(state.ratios.p95,1);
  }
});

test('a P95-only regression in one view rejects global promotion despite a claimed passed gate',()=>{
  const f=fixture();f.report.gates={performanceWithinFivePercent:true};
  for(const cohort of f.report.cohorts.filter(cohort=>cohort.localShadowQueries)){
    const state=cohort.states.find(state=>state.name==='ground-idle');
    for(const sample of state.gpu.slice(36))sample.gpuFrameMs=11;
  }
  const r=run(f);assert.equal(r.states['ground-idle'].ratios.median,1);
  assert.equal(r.states['ground-idle'].ratios.p95,1.1);assert.equal(r.gates.performanceWithinFivePercent,false);
});

test('six-state camera protocol rejects wrong poses, settings, banks, incomplete frames and resource churn',()=>{
  for(const mutate of [
    f=>{f.report.schema=1;},f=>{f.settings.scratchPoison=true;},
    f=>{f.report.sequence[0]=true;},f=>{f.report.cohorts[2].states.pop();},
    f=>{f.report.cohorts[0].states[0].view={};},
    f=>{f.report.cohorts[0].states[0].frame.shadowMode=3;},
    f=>{f.report.cohorts[0].ready.reliefSource.current='full';},
    f=>{f.report.cohorts[0].ready.core.state='compiling';},
    f=>{f.report.cohorts[0].states[0].gpu[0].gpuPassTruncated=true;},
    f=>{delete f.report.cohorts[0].states[0].gpu[0].gpuPassMs['pro-output'];},
    f=>{f.report.cohorts[0].states[0].counters[0].textures=1;},
    f=>{f.report.errors.push('device lost');},
  ]){const f=fixture();mutate(f);assert.throws(()=>run(f));}
});
