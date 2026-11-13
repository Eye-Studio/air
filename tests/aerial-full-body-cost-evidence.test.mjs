import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateFullBodyAerialCost as evaluate} from '../tools/aerial-full-body-cost-evidence.mjs';
import {AERIAL_HDR_STATES} from '../tools/verify-aerial-rgb-rhi.mjs';

function fixture() {
  const sequence=['canonical','candidate','candidate','canonical','canonical','candidate'];
  return {schema:1,sequence,warmFrames:8,measuredFrames:32,errors:[],diagnostics:[],
    fullBodyCostPolicy:{kind:'qa-full-body-cost-only',considered:6000,admitted:2000,rejected:4000,
      defaultChanged:false,qualityCertified:false},
    cohorts:sequence.map((role,index)=>({index,enabled:role==='candidate',states:AERIAL_HDR_STATES.map(name=>({name,
      frames:Array.from({length:40},(_,i)=>{
        const active=role==='candidate'&&name.endsWith('ground');
        return {core:{state:'ready'},reflections:{base:'ready',baseError:null},relief:{current:'point-pair-v3-v4'},
          gpu:{gpuFrameMs:i<8?1000:active?8:10,gpuPassTruncated:false,gpuPassMs:{'pro-trace':1,
            ...(active?{'aerial-volume-demand':.1,'aerial-volume-produce':1,'aerial-volume-resolve':1}:{'pro-atmosphere':2})}},
          cpu:{submitMs:1,fencedMs:active?9:11},counters:{buffers:0,textures:0,writeTextureCalls:0},
          totals:{buffers:10,textures:10,writeTextureCalls:2},
          aerial:index===0?{selection:null,automatic:{requested:false,state:'unrequested'}}:
            {selection:{requested:role==='candidate',active,coverage:{fraction:active?1:.5,includedCells:active?64:32,totalCells:64}}}};
      })}))}))};
}

test('instrumented completion diagnostics cannot qualify as a cost trial',()=>{
  const report=fixture();report.completionPhaseDiagnostic=true;
  assert.throws(()=>evaluate(report),/diagnostic/);
});
const candidate=(r,name='view-ground')=>r.cohorts[1].states.find(s=>s.name===name).frames[8];
test('ground-only full-body policy passes original cost gates without horizon-benefit substitution',()=>{
  const report=fixture(),before=structuredClone(report),r=evaluate(report);
  assert.equal(r.costAccepted,true);assert.equal(r.result.groundGain,true);
  assert.equal(r.qualityAccepted,false);assert.equal(r.runtimeAccepted,false);
  assert.ok(r.activeFrames>0&&r.inactiveFrames>0);
  assert.ok(r.result.states.filter(s=>s.name.endsWith('horizon')).every(s=>s.safe&&!s.active));
  assert.deepEqual(report,before);
});
test('partial active, full inactive, inconsistent coverage and missing candidate selection reject',()=>{
  for(const mutate of [f=>{f.aerial.selection.coverage={fraction:.5,includedCells:32,totalCells:64};},
    f=>{f.aerial.selection.active=false;},f=>{f.aerial.selection.coverage.includedCells=63;},
    f=>{f.aerial.selection.coverage.totalCells=128;},f=>{f.aerial.selection=null;}]) {
    const r=fixture();mutate(candidate(r));assert.throws(()=>evaluate(r));
  }
});
test('missing required pass and work hidden in inactive states reject',()=>{
  for(const name of ['aerial-volume-demand','aerial-volume-produce','aerial-volume-resolve']) {
    const r=fixture();delete candidate(r).gpu.gpuPassMs[name];assert.throws(()=>evaluate(r));
    const s=fixture();candidate(s,'view-horizon').gpu.gpuPassMs[name]=.1;assert.throws(()=>evaluate(s));
  }
  const r=fixture();delete candidate(r,'view-horizon').gpu.gpuPassMs['pro-atmosphere'];assert.throws(()=>evaluate(r));
});
test('missing/stale marker and nonpositive/unbalanced counters reject',()=>{
  for(const mutate of [r=>{delete r.fullBodyCostPolicy;},r=>{r.fullBodyCostPolicy.kind='volume';},
    r=>{r.fullBodyCostPolicy.defaultChanged=true;},r=>{r.fullBodyCostPolicy.qualityCertified=true;},
    r=>{r.fullBodyCostPolicy.considered++;},r=>{r.fullBodyCostPolicy.admitted=0;},
    r=>{r.fullBodyCostPolicy.rejected=NaN;}]) {const r=fixture();mutate(r);assert.throws(()=>evaluate(r));}
});
test('shared tail safety, readiness, drift and allocation gates remain intact',()=>{
  const r=fixture();
  for(const c of r.cohorts.filter(c=>c.enabled)) {
    const state=c.states.find(s=>s.name==='view-horizon');
    for(const f of state.frames.slice(35)){f.gpu.gpuFrameMs=30;f.cpu.fencedMs=31;}
  }
  const result=evaluate(r);assert.equal(result.costAccepted,false);
  assert.equal(result.result.states.find(s=>s.name==='view-horizon').safe,false);
  for(const mutate of [f=>{f.core.state='pending';},f=>{f.gpu.gpuPassTruncated=true;},
    f=>{f.counters.textures=1;},f=>{f.relief.current='single-point-v3';}]) {
    const s=fixture();mutate(candidate(s));assert.throws(()=>evaluate(s));
  }
});
