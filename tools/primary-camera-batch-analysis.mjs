import { RETAINED_PRIMARY_CAPTURE,RETAINED_PRIMARY_SOURCE } from './retained-primary-stage.mjs';
const check=(ok,text)=>{if(!ok)throw Error('Primary camera batch: '+text);};
const close=(a,b)=>typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-9;
const median=a=>{const b=[...a].sort((a,b)=>a-b);return(b[2]+b[3])/2;};
export function analyzePrimaryCameraBatch(r,{expectedSourceSha=RETAINED_PRIMARY_SOURCE}={}){
  check(r?.kind==='isolated-primary-camera-batch'&&r.captureSha256===RETAINED_PRIMARY_CAPTURE&&r.sourceSha256===expectedSourceSha,'source identity');
  check(r.singleSubmission===true&&r.submissions===1&&r.mapCalls===1,'one submission/map required');
  check(r.ordinaryFrame===false&&r.performanceAccepted===false&&r.fps===null,'isolated scope required');
  check(r.drawsPerView===8&&r.discardFirstDraws===2&&r.observations?.length===25,'fixed A/B/A schedule required');
  check(r.uniformSha256?.join(',')==='7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53,19da4f72d1a38367327e186d38e5ced4c89bff7d8eb4ef559c75ef2249bfb9dc,7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53','camera byte identities');
  check(Number.isFinite(r.timestampPeriodNs)&&r.timestampPeriodNs>0&&Number.isFinite(r.hostQueueFenceMs)&&r.hostQueueFenceMs>0,'clock metadata required');
  const hashes=[null,null,null],times=[[],[],[]];
  for(const [run,row]of r.observations.entries()){
    const view=run===0?0:Math.floor((run-1)/8);
    check(row.run===run&&row.omitted===(run===0)&&row.view===['before','horizon','after'][view],'run identity');
    check(typeof row.gpuTicks==='string'&&/^(0|[1-9]\d*)$/.test(row.gpuTicks),'integer ticks');
    const ticks=BigInt(row.gpuTicks);check(ticks<=0xffffffffffffffffn,'u64 tick range');
    if(ticks===0n)check(row.gpuMs===null,'zero is unmeasurable, not free');
    else check(close(row.gpuMs,Number(ticks)*r.timestampPeriodNs/1e6)&&row.gpuMs<=r.hostQueueFenceMs+1,'native timing conversion/span');
    check(row.planes?.length===4,'four planes');
    const current=row.planes.map((p,i)=>{
      check(p.plane===i&&/^[0-9a-f]{64}$/.test(p.sha256)&&p.nonfiniteWords===(run===0?788*559*4:0),'finite/poison coverage');return p.sha256;
    });
    if(run){
      if(hashes[view])check(current.join()===hashes[view].join(),'exact within-view repeats');else hashes[view]=current;
      times[view].push(row.gpuMs);
    }
  }
  check(hashes[0].join()===hashes[2].join()&&hashes[0].join()!==hashes[1].join(),'restored/discriminating camera controls');
  const medians=[],within=[];
  for(const a of times){
    if(a.slice(2).some(v=>v===null)){medians.push(null);within.push(null);continue;}
    const values=a.slice(2),early=[...values.slice(0,3)].sort((a,b)=>a-b),late=[...values.slice(3)].sort((a,b)=>a-b);
    medians.push(median(values));within.push(Math.abs(late[1]/early[1]-1));
  }
  const drift=medians[0]!==null&&medians[2]!==null?Math.abs(medians[2]/medians[0]-1):null;
  const equal=(a,b)=>a===null&&b===null||close(a,b);
  check(medians.every((v,i)=>equal(v,r.viewMedianGpuMs?.[i]))&&within.every((v,i)=>equal(v,r.withinViewDriftRatios?.[i]))&&equal(drift,r.controlDriftRatio),'summary matches raw samples');
  check(r.requiredDriftRatio===.05,'fixed five-percent health gate');
  const qualified=times.flat().every(v=>v!==null)&&drift!==null&&drift<=.05&&within.every(v=>v!==null&&v<=.05);
  check(r.timingComparisonQualified===qualified,'comparison admission mismatch');
  return {viewMedianGpuMs:medians,withinViewDriftRatios:within,controlDriftRatio:drift,
    timingComparisonQualified:qualified,orientationCostRatios:qualified?[medians[1]/medians[0],medians[1]/medians[2]]:null,
    performanceAccepted:false,fps:null};
}
