import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseNsightRegimes} from './analyze-nsight-regimes.mjs';

const ids={sm:'GPUTrace.sm__throughput.avg.pct_of_peak_sustained_elapsed',
  dram:'FBSP.TriageSCG.dramc__throughput.avg.pct_of_peak_sustained_elapsed',
  l1texScoreboard:'GPUTrace.PCSampler.tpc__warps_issue_stalled_long_scoreboard_pipe_l1tex.avg.per_cycle_elapsed',
  noInstruction:'GPUTrace.PCSampler.tpc__warps_issue_stalled_no_instruction.avg.per_cycle_elapsed'};
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
export function verifyLocalShadowNsight({guard,ready,events,regimes}){
  assert.equal(guard.profilerExit,0);assert.equal(guard.failure,null);assert.deepEqual(guard.cleanupErrors,[]);
  assert.equal(guard.clockPolicy,'unaltered');assert.equal(guard.performanceAccepted,false);
  assert.equal(guard.targetModules.length,1);
  assert.equal(guard.targetModules[0].pid,ready.pid);
  assert.equal(guard.targetModules[0].sha256,'81ADCFD8253C3489BE720DA7E30F16004DC9A1F02A8B418C6C3AEF4993032E6D');
  assert.deepEqual(ready.setting,{mode:2,pose:1});
  const lines=events.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  assert.equal(lines.shift(),'event_text\ttime_ms');
  const timings=lines.map(line=>{const [label,value,...rest]=line.split('\t');assert.equal(rest.length,0);
    assert.match(value,/^\d+(?:\.\d+)?$/);const ms=Number(value);assert.ok(Number.isFinite(ms)&&ms>=0);return{label,ms};});
  const parsed=parseNsightRegimes(regimes),roles={};
  for(const role of ['reference','candidate']){
    const label=`AirLocalProfile/${role}/specular-tiled-light-transport`;
    const rows=parsed.rows.filter(r=>r.label===label),times=timings.filter(r=>r.label===label);
    assert.equal(rows.length,6);assert.equal(times.length,6);
    const metrics=Object.fromEntries(Object.entries(ids).map(([key,id])=>{
      const values=rows.map(row=>row.metrics[id]);assert.ok(values.every(v=>typeof v==='number'&&Number.isFinite(v)));
      return[key,{id,unweightedMean:mean(values),min:Math.min(...values),max:Math.max(...values)}];
    }));
    roles[role]={records:6,meanInstrumentedRangeMs:mean(times.map(t=>t.ms)),metrics};
  }
  return{roles,regimeRecords:parsed.rows.length,eventRecords:timings.length,
    scope:'Short instrumented mode2/pose1 capture only; not uninstrumented P95/FPS or causal source attribution',
    units:'sm/dram:percent sustained peak; scoreboard/noInstruction:sampled warps per elapsed cycle, not percent/time share',
    targetCompletion:'Nsight terminates its target after capture; no final RHI cleanup/frame acceptance report',performanceAccepted:false};
}
export async function readLocalShadowNsight(directory){
  const read=typeof directory==='function'?directory:name=>readFile(resolve(directory,name));
  return verifyLocalShadowNsight({guard:JSON.parse(await read('guard.json')),ready:JSON.parse(await read('probe/profile-ready.json')),
    events:(await read('trace/BASE_UNLOCKED/D3DPERF_EVENTS.xls')).toString(),regimes:(await read('trace/BASE_UNLOCKED/GPUTRACE_REGIMES.xls')).toString()});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await readLocalShadowNsight(process.argv[2]),null,2));
