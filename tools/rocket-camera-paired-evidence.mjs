import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {rocketViewSweep} from './helpers/rocket-view-sweep.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const sequence=[false,true,true,false,false,true];
const passes=['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport',
  'pro-atmosphere','rigid-pro-surface','pro-output','post-pass-0','beginRenderPass'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const timing=value=>assert.ok(Number.isFinite(value)&&value>=0,'Finite timing');

/** Schema 2 explicitly qualifies six view/light states. It cannot qualify the
 * older schema-1 paired protocol, source acquisition, or ordinary browser FPS.
 */
export function validateRocketCameraPaired(report,images,settings) {
  assert.equal(report.schema,2);assert.equal(report.cameraResidency,true);
  assert.equal(settings.cameraResidency,true);assert.equal(settings.cameraPaired,true);
  assert.notEqual(settings.scratchPoison,true,'Poison correctness is a separate capture');
  assert.deepEqual(report.sequence,sequence);assert.equal(report.cohorts.length,6);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  const [x,y,z]=settings.mission.forward;
  const views=rocketViewSweep(settings.view,{x,y,z});
  const expected=views.flatMap(item=>['lit','idle'].map(light=>({name:item.name+'-'+light,view:item.view,light})));
  const references=new Map(),raw=new Map();
  for(const item of expected)raw.set(item.name,{baseline:[],candidate:[]});
  for(const [index,cohort]of report.cohorts.entries()){
    assert.equal(cohort.index,index);assert.equal(cohort.localShadowQueries,sequence[index]);
    assert.equal(cohort.ready.core.state,'ready');assert.equal(cohort.ready.core.error,null);
    assert.equal(cohort.ready.reflection.base,'ready');assert.equal(cohort.ready.reflection.baseError,null);
    assert.equal(cohort.ready.gpuTiming.available,true);
    assert.deepEqual(cohort.ready.reliefSource,{current:'point-pair-v3-v4',requested:null,
      state:'unrequested',waitingFor:null,error:null});
    assert.equal(cohort.states.length,expected.length);
    for(const [at,state]of cohort.states.entries()){
      const item=expected[at];assert.equal(state.name,item.name);assert.deepEqual(state.view,item.view);
      assert.deepEqual(state.frame,{shadowMode:0,headlampIntensity:item.light==='lit'?25:0,lineCount:0});
      assert.equal(state.gpu.length,40);assert.equal(state.cpu.length,28);assert.equal(state.counters.length,28);
      for(const sample of state.gpu){
        timing(sample.gpuFrameMs);assert.equal(sample.gpuPassTruncated,false);
        for(const pass of passes)timing(sample.gpuPassMs[pass]);
        for(const value of Object.values(sample.gpuPassMs))timing(value);
      }
      for(const sample of state.cpu){timing(sample.submitMs);timing(sample.fencedMs);}
      for(const sample of state.counters){
        assert.equal(sample.buffers,0);assert.equal(sample.textures,0);assert.equal(sample.writeTextureCalls,0);
        assert.ok(Number.isSafeInteger(sample.writeBufferBytes)&&sample.writeBufferBytes>=0);
      }
      const name=`paired-${index}-${item.name}`,bytes=images[name];
      assert.equal(state.image.name,name);assert.ok(Buffer.isBuffer(bytes)&&bytes.length===1024*640*4);
      assert.equal(sha(bytes),state.image.sha256);
      let energy=0;for(let p=0;p<bytes.length;p+=4)energy+=bytes[p]+bytes[p+1]+bytes[p+2];
      assert.ok(energy>1024*640,'Nonblack view');
      if(references.has(item.name))assert.ok(references.get(item.name).equals(bytes),'Same-state image parity');
      else references.set(item.name,bytes);
      raw.get(item.name)[cohort.localShadowQueries?'candidate':'baseline'].push(...state.gpu.slice(12));
    }
  }
  let changedPixels=0;
  for(const view of views){
    const a=references.get(view.name+'-lit'),b=references.get(view.name+'-idle');
    for(let p=0;p<a.length;p+=4)if(a[p]!==b[p]||a[p+1]!==b[p+1]||a[p+2]!==b[p+2])changedPixels++;
  }
  assert.ok(changedPixels>100,'A real headlamp witness is required across the views');
  const states=Object.fromEntries([...raw].map(([name,variants])=>{
    const summary=Object.fromEntries(Object.entries(variants).map(([key,samples])=>{
      assert.equal(samples.length,84);
      return[key,{gpu:summarizeMs(samples.map(sample=>sample.gpuFrameMs)),
        passes:Object.fromEntries(passes.map(pass=>[pass,summarizeMs(samples.map(sample=>sample.gpuPassMs[pass]))]))}];
    }));
    const ratio=(a,b)=>a===0?(b===0?1:null):b/a;
    const median=ratio(summary.baseline.gpu.medianMs,summary.candidate.gpu.medianMs);
    const p95=ratio(summary.baseline.gpu.p95Ms,summary.candidate.gpu.p95Ms);
    return[name,{...summary,ratios:{median,p95},withinFivePercent:median!==null&&p95!==null&&median<=1.05&&p95<=1.05}];
  }));
  return{states,changedPixels,gates:{protocolValid:true,imageParity:true,zeroMeasuredResourceChurn:true,
    performanceWithinFivePercent:Object.values(states).every(state=>state.withinFivePercent)},
    limits:'Same-device supplied v4 frozen captures only; acquisition/source-byte identity and execution provenance require independent evidence. Not browser FPS, default analytic shadows, or native parity.'};
}
