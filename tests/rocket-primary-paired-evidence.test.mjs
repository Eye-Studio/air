import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {rocketViewSweep} from '../tools/helpers/rocket-view-sweep.mjs';
import {validatePrimaryPairedEvidence} from '../tools/rocket-primary-paired-evidence.mjs';

const passes=['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport','pro-atmosphere',
  'rigid-pro-surface','pro-output','post-pass-0','beginRenderPass'];
function fixture(){
  const settings={primaryPaired:true,view:{width:512,height:320,camPos:{x:1,y:2,z:3},camForward:{x:0,y:-.2,z:1}},mission:{forward:[0,1,0]}};
  const views=rocketViewSweep(settings.view,{x:0,y:1,z:0}),images={};
  const sequence=[false,true,true,false,false,true];
  const report={schema:1,sequence,errors:[],diagnostics:[],cohorts:sequence.map((enabled,i)=>({index:i,primaryParentDirectionalBounds:enabled,
    ready:{core:{state:'ready'},reflection:{base:'ready',baseError:null},gpuTiming:{available:true}},
    states:views.map((c,j)=>{
      const bytes=Buffer.alloc(1024*640*4,30+j*50),name=`primary-pair-${i}-${c.name}`;images[name]=bytes;
      return{name:c.name,view:c.view,image:{name,sha256:createHash('sha256').update(bytes).digest('hex')},
        gpu:Array.from({length:40},(_,k)=>({gpuFrameMs:k<12?100:enabled&&j===1?8:10,gpuPassTruncated:false,
          gpuPassMs:Object.fromEntries(passes.map(p=>[p,1]))})),cpu:Array.from({length:28},()=>({submitMs:1,fencedMs:12})),
        counters:Array.from({length:28},()=>({buffers:0,textures:0,writeTextureCalls:0}))};
    })}))};return{settings,images,report};
}
test('paired verifier excludes warmup, requires84frames/state and recomputes fixed gain/nonregression gates',()=>{
  const {report,images,settings}=fixture(),r=validatePrimaryPairedEvidence(report,images,settings);
  assert.equal(r.variants.baseline.horizon.measuredFrames,84);assert.equal(r.variants.candidate.horizon.gpu.medianMs,8);
  assert.equal(r.ratios.horizon.median,.8);assert.equal(r.passed,true);
});
test('good horizon median cannot hide an unrelated-view or P95 regression',()=>{
  for(const mode of ['sky','tail']){
    const f=fixture();
    for(const c of f.report.cohorts.filter(c=>c.primaryParentDirectionalBounds)){
      const s=c.states.find(s=>s.name===(mode==='sky'?'sky':'horizon'));
      if(mode==='sky')for(const g of s.gpu.slice(12))g.gpuFrameMs=11;
      else for(const g of s.gpu.slice(-2))g.gpuFrameMs=20;
    }
    assert.equal(validatePrimaryPairedEvidence(f.report,f.images,f.settings).passed,false);
  }
});
test('byte differences fail fidelity even when rehashed and identical across candidate owners',()=>{
  const f=fixture();
  for(const c of f.report.cohorts.filter(c=>c.primaryParentDirectionalBounds)){
    const s=c.states[1];f.images[s.image.name][0]++;
    s.image.sha256=createHash('sha256').update(f.images[s.image.name]).digest('hex');
  }
  const r=validatePrimaryPairedEvidence(f.report,f.images,f.settings);
  assert.equal(r.differences.horizon.changedPixels,1);assert.equal(r.gates.imageParity,false);assert.equal(r.passed,false);
});
test('wrong variant/pose, missing samples, invalid pipeline, GPU errors/churn and counters cannot qualify',()=>{
  for(const mutate of [f=>f.report.cohorts[0].primaryParentDirectionalBounds=true,
    f=>f.report.cohorts[0].states[0].view={...f.report.cohorts[0].states[0].view,width:511},
    f=>f.report.cohorts[0].states[0].gpu.pop(),f=>f.report.cohorts[0].ready.reflection.base='pending',
    f=>f.report.errors.push('device lost'),f=>f.report.cohorts[0].states[0].counters[0].textures++,
    f=>f.settings.traceCounters=true]){
    const f=fixture();mutate(f);assert.throws(()=>validatePrimaryPairedEvidence(f.report,f.images,f.settings));
  }
});
