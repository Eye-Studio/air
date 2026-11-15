import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readPointStatsMemoRhiRequest as read} from '../tools/helpers/point-statistics-memo-rhi-policy.mjs';
import {validateMemoFrameCost} from '../tools/point-pair-rhi-evidence.mjs';
import {createHash} from 'node:crypto';
const keys=['AIR_ROCKET_POINT_STATS_MEMO','AIR_ROCKET_ATMOSPHERE_FRAME_PAIR','AIR_ROCKET_UI_LIGHTING',
  'AIR_ROCKET_CAMERA_RESIDENCY','AIR_ROCKET_NEAR_GROUND','AIR_ROCKET_VIEW_SWEEP','AIR_ROCKET_SUN_SWEEP'];
const good=Object.freeze(Object.fromEntries(keys.map(key=>[key,'1'])));
test('full-RHI memo is explicit and cannot inherit old atmosphere/source candidates',()=>{
  assert.equal(read({}),false);assert.equal(read({AIR_ROCKET_POINT_STATS_MEMO:'0'}),false);
  assert.equal(read(good),true);
  for(const key of keys.slice(1))assert.throws(()=>read({...good,[key]:undefined}));
  assert.equal(read({...good,AIR_ROCKET_POINT_STATS_MEMO:undefined}),false);
  for(const key of ['AIR_ROCKET_ATMOSPHERE_BUDGET','AIR_ROCKET_POINT_PAIR_ELISION','AIR_ATMOSPHERE_QUERY_CAPACITY',
    'AIR_LOCAL_EMITTER_DEMAND_RHI','AIR_ROCKET_TERRAIN_PRIMARY','AIR_ROCKET_HEADLAMP'])assert.throws(()=>read({...good,[key]:'1'}));
  assert.throws(()=>read({AIR_ROCKET_POINT_STATS_MEMO:'true'}),/Strict/);
});
test('runner routes one atmosphere-only source swap with inclusive timing and HDR controls',async()=>{
  const source=await readFile(new URL('../tools/rocket-rhi-frame-gpu.mjs',import.meta.url),'utf8');
  assert.match(source,/pointStatsMemo\?memoizePointStatistics\(source,context.window.EngineWgslModuleSelector\)/);
  assert.match(source,/entryPoints:pointPairAtmosphereOnly\|\|pointStatsMemo\?\['atmosphereMain'\]:null/);
  assert.match(source,/const inclusiveFramePair=skyZeroLong\|\|reuseQuadrature\|\|pointPairElision\|\|pointStatsMemo/);
  assert.match(source,/if\(skyZeroLong\|\|pointPairElision\|\|pointStatsMemo\)/);
  assert.match(source,/pointStatisticsMemo:true,atmosphereOnly:true,atmosphereBudget:false/);
  assert.match(source,/pointPairParentElision:!pointStatsMemo/);
});

function frame(candidate=9,candidateFence=candidate,atmosphere=2) {
  const order=['canonical','candidate','candidate','canonical','canonical','candidate'];
  const image=Buffer.alloc(1024*640*4),images={},sha256=createHash('sha256').update(image).digest('hex');
  const report={schema:3,name:'test',warmFramesPerCohort:8,measuredFramesPerCohort:32,
    transitionInclusive:true,order,errors:[],diagnostics:[],cohorts:order.map((role,index)=>{
      const name='frame-pair-test-'+index+'-'+role;images[name]=image;
      return {role,index,image:{name,sha256},gpu:Array.from({length:40},()=>({
        gpuFrameMs:role==='candidate'?candidate:10,gpuPassTruncated:false,gpuPassMs:{'pro-atmosphere':atmosphere}})),
        cpu:Array.from({length:40},()=>({submitMs:1,fencedMs:role==='candidate'?candidateFence:10})),
        counters:Array.from({length:40},()=>({buffers:0,textures:0,writeTextureCalls:0}))};
    })};
  return {report,images};
}
test('memo evidence retains drift/tail gates and requires real material gain and fenced non-regression',()=>{
  const check=x=>validateMemoFrameCost(x.report,x.images);
  assert.equal(check(frame()).accepted,true);
  assert.equal(check(frame(9.8)).accepted,false,'2% gain cannot pass a 5% gate');
  assert.equal(check(frame(9,11)).accepted,false,'Fenced regression cannot be hidden by GPU gain');
  const drift=frame();drift.report.cohorts[5].gpu.forEach(x=>{x.gpuFrameMs=10;});
  assert.equal(check(drift).accepted,false,'Same-role drift must remain binding');
  const invalid=frame();delete invalid.report.cohorts[0].gpu[0].gpuPassMs['pro-atmosphere'];
  assert.throws(()=>check(invalid));
});
