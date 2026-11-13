import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const prefix='AirLocalProfile/workload/RocketCapture/steady/';
const numeric=/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const metrics={sm:'GPUTrace.sm__throughput.avg.pct_of_peak_sustained_elapsed',
  dram:'FBSP.TriageSCG.dramc__throughput.avg.pct_of_peak_sustained_elapsed'};
function table(text){
  assert.ok(typeof text==='string'&&Buffer.byteLength(text)<=2*1024**2,'Bounded TSV required');
  const lines=text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
  assert.ok(lines.length>1&&lines.length<=1001,'Bounded nonempty TSV rows');
  const header=lines.shift().split('\t');assert.equal(new Set(header).size,header.length);
  const rows=lines.map(line=>{const row=line.split('\t');assert.equal(row.length,header.length);return row;});
  return{header,rows};
}
function finite(text){assert.match(text,numeric);const n=Number(text);assert.ok(Number.isFinite(n)&&n>=0);return n;}
const summary=a=>({records:a.length,meanMs:a.reduce((s,v)=>s+v,0)/a.length,minMs:Math.min(...a),maxMs:Math.max(...a)});

export function verifyRocketAtmosphereProfile({guard,ready,events,regimes,log,frame}){
  assert.equal(guard.profilerExit,0);assert.equal(guard.failure,null);assert.deepEqual(guard.cleanupErrors,[]);
  assert.equal(guard.clockPolicy,'unaltered');assert.equal(guard.sourceSampling,false);
  assert.equal(guard.shaderPipelineCollection,false);assert.equal(guard.performanceAccepted,false);
  assert.ok(guard.arguments.includes('--disable-collect-shader-pipelines'));
  assert.ok(!guard.arguments.includes('--real-time-shader-profiler'));
  assert.equal(guard.ready.pid,ready.pid);assert.equal(guard.ready.token,ready.token);
  assert.equal(guard.targetModules.length,1);assert.equal(guard.targetModules[0].pid,ready.pid);
  assert.equal(guard.targetModules[0].sha256.toLowerCase(),'81adcfd8253c3489be720da7e30f16004dc9a1f02a8b418c6c3aef4993032e6d');
  assert.equal(ready.state,'sun-0-horizon');assert.equal(ready.warmFrames,8);
  assert.equal(ready.profileCapture,true);assert.equal(ready.profilePasses,true);
  assert.equal(ready.atmosphereQueryBudget,1e-4);
  assert.equal(ready.view.resolutionWidth,512);assert.equal(ready.view.resolutionHeight,320);
  assert.equal(ready.requiredSteadyPassLabel,'RocketCapture/steady/pro-atmosphere');
  assert.equal(ready.readiness.core.state,'ready');assert.equal(ready.readiness.reflections.base,'ready');
  assert.equal(ready.readiness.core.error,null);assert.equal(ready.readiness.reflections.baseError,null);
  assert.equal(ready.readiness.relief.current,'point-pair-v3-v4');assert.equal(ready.readiness.relief.error,null);
  assert.ok(typeof log==='string'&&Buffer.byteLength(log)<=2*1024**2,'Bounded log required');
  const eventTable=table(events),counterTable=table(regimes);
  assert.deepEqual(eventTable.header,['event_text','time_ms']);
  assert.equal(counterTable.header[0],'flattened_event_name');
  assert.equal(eventTable.rows.length,counterTable.rows.length,'Ordered labels must join without guesses');
  const index=guard.arguments.indexOf('--limit-to-submits');assert.ok(index>=0);
  const expected=Number(guard.arguments[index+1]);assert.ok([1,12].includes(expected));
  const timings={},counters={};let missingCells=0;
  const metricIndices=Object.entries(metrics).map(([name,id])=>{const i=counterTable.header.indexOf(id);assert.ok(i>0);return[name,i];});
  for(let i=0;i<eventTable.rows.length;i++){
    const[label,value]=eventTable.rows[i],row=counterTable.rows[i];
    assert.equal(row[0],label);assert.ok(label.startsWith(prefix),'Only observed steady ranges qualify');
    const name=label.slice(prefix.length);assert.match(name,/^[a-zA-Z0-9-]+$/);
    (timings[name]??=[]).push(finite(value));
    for(const[key,column]of metricIndices){
      const record=(counters[name]??={})[key]??={available:[],missingRecords:0};
      const cell=row[column];
      if(cell==='nan'||cell==='N/A'||cell===''){record.missingRecords++;missingCells++;}
      else record.available.push(finite(cell));
    }
  }
  for(const name of ['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport','pro-atmosphere','pro-output'])
    assert.equal(timings[name]?.length,expected,'Named range record count required: '+name);
  assert.ok(typeof frame==='string'&&Buffer.byteLength(frame)<1024);
  const frameCells=frame.replace(/^\uFEFF/,'').trim().split('\t');
  assert.equal(frameCells.length,2);assert.equal(frameCells[0],'GPU frame time');
  const warnings=/periodic sampling data was dropped/i.test(log);
  return{eventRecords:eventTable.rows.length,passes:Object.fromEntries(Object.entries(timings).map(([name,values])=>[name,summary(values)])),
    counters,missingSelectedMetricCells:missingCells,samplingDropWarning:warnings,
    counterCoverageComplete:!warnings&&missingCells===0,
    exportedCaptureFrameMs:finite(frameCells[1]),
    scope:'Instrumented range durations only; missing counters are unknown, not zero. No source-PC/register cause, ordinary FPS or quality acceptance.',
    performanceAccepted:false};
}
export async function readRocketAtmosphereProfile(directory){
  const read=name=>readFile(resolve(directory,name),'utf8');
  return verifyRocketAtmosphereProfile({guard:JSON.parse(await read('guard.json')),ready:JSON.parse(await read('profile-ready.json')),
    events:await read('D3DPERF_EVENTS.xls'),regimes:await read('GPUTRACE_REGIMES.xls'),
    log:await read('capture.stdout.log'),frame:await read('FRAME.xls')});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await readRocketAtmosphereProfile(process.argv[2]),null,2));
