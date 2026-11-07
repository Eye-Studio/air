// Descriptive health check, not renderer performance or quality admission.
import { RETAINED_PRIMARY_CAPTURE,RETAINED_PRIMARY_SOURCE } from './retained-primary-stage.mjs';
const check=(ok,message)=>{if(!ok)throw Error('Retained Primary: '+message);};
const median=values=>{const a=[...values].sort((x,y)=>x-y);return a[Math.floor(a.length/2)];};
export function analyzeRetainedPrimary(report){
  check(report?.kind==='isolated-retained-primary-profile'&&report.captureSha256===RETAINED_PRIMARY_CAPTURE
    &&report.sourceSha256===RETAINED_PRIMARY_SOURCE
    &&report.ordinaryFrame===false&&report.performanceAccepted===false&&report.fps===null,'explicit isolated source required');
  check(report.draws===8&&report.discardFirstDraws===2&&report.observations?.length===9,'fixed observation schedule required');
  check(JSON.stringify(report.frame)==='[788,559]'&&JSON.stringify(report.dispatch)==='[99,70,1]','whole mono view required');
  const period=report.timestampPeriodNs;
  check(Number.isFinite(period)&&period>0,'native timestamp period required');
  const hashes=report.observations[1].planes?.map(p=>p.sha256);
  check(hashes?.length===4&&hashes.every(h=>/^[0-9a-f]{64}$/.test(h)),'four output hashes required');
  const times=[];
  for(const [run,row]of report.observations.entries()){
    check(row.run===run&&row.omitted===(run===0)&&row.planes?.length===4,'ordered omission and real draws required');
    check(typeof row.gpuTicks==='string'&&/^(0|[1-9]\d*)$/.test(row.gpuTicks),'canonical integer ticks required');
    const ticks=BigInt(row.gpuTicks);check(ticks<=0xffffffffffffffffn,'u64 ticks required');
    if(ticks===0n)check(row.gpuMs===null,'equal endpoints must be unmeasurable');
    else check(Number.isFinite(row.gpuMs)&&Math.abs(row.gpuMs-Number(ticks)*period/1e6)<1e-9,'timestamp conversion mismatch');
    for(const [plane,p]of row.planes.entries()){
      check(typeof p.sha256==='string'&&/^[0-9a-f]{64}$/.test(p.sha256),'plane SHA required');
      check(p.plane===plane&&p.historicalIsOracle===false,'historical data is not an oracle');
      check(p.nonfiniteWords===(run===0?788*559*4:0),'poison omission/finite coverage mismatch');
      check(Number.isInteger(p.historicalMismatchedWords)&&p.historicalMismatchedWords>=0
        &&p.historicalMismatchedWords<=788*559*4,'bounded historical difference count required');
      if(run>0)check(p.sha256===hashes[plane],'nonidentical repeated output');
    }
    if(run>0)times.push(row.gpuMs);
  }
  const unmeasurable=times.filter(t=>t===null).length;
  check(report.unmeasurableDraws===unmeasurable,'measurement count mismatch');
  if(unmeasurable){
    check(report.medianGpuMs===null,'unmeasurable real work suppresses its timing summary');
    return {steadyTimingEstablished:false,unmeasurableDraws:unmeasurable,performanceAccepted:false,fps:null};
  }
  const measured=times.slice(2),sorted=[...measured].sort((a,b)=>a-b);
  const descriptiveMedian=(sorted[2]+sorted[3])/2;
  check(Math.abs(report.medianGpuMs-descriptiveMedian)<1e-9,'descriptive median mismatch');
  const early=median(measured.slice(0,3)),late=median(measured.slice(3));
  return {times,descriptiveMedianGpuMs:descriptiveMedian,firstGpuMs:times[0],lastGpuMs:times.at(-1),
    monotonicIncreasing:times.every((v,i)=>i===0||v>times[i-1]),
    splitMedianDriftRatio:Math.abs(late/early-1),steadyTimingEstablished:false,
    performanceAccepted:false,fps:null};
}
