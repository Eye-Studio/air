import { coreGridPoison } from './relief-core-grid-cases.mjs';
const check=(ok,text)=>{if(!ok)throw Error('Body query profile readback: '+text);};
const bytes=(b,n)=>Buffer.isBuffer(b)&&!(b.buffer instanceof SharedArrayBuffer)&&b.length===n;
export function analyzeBodyQueryProfile({queries,expected,outputs,timing,passes,batchSize}){
  check(Buffer.isBuffer(queries)&&queries.length>0&&queries.length%32===0&&queries.length<=65536*32
    &&!(queries.buffer instanceof SharedArrayBuffer),'Owned bounded query stream required');
  const count=queries.length/32;
  const warmups=passes?.[0]?.name==='warm-0'?8:1,beforeIndex=warmups;
  const fullRange=passes?.[beforeIndex+1]?.name==='full-range',startIndex=beforeIndex+(fullRange?2:1);
  check(bytes(expected,count*4)&&Number.isInteger(batchSize)&&batchSize>0&&batchSize<=1024
    &&Array.isArray(passes)&&Array.from(passes).every(Boolean)&&passes.length===Math.ceil(count/batchSize)+warmups+(fullRange?3:2)
    &&bytes(timing,passes.length*16),'Exact baseline/timestamp extents required');
  for(const name of ['warm','before',...(fullRange?['fullRange']:[]),'ranges','after']){
    const raw=outputs?.[name];check(bytes(raw,(count+4)*4)&&raw.subarray(0,count*4).equals(expected)
      &&raw.subarray(count*4).equals(coreGridPoison(16)),'Every original/ranged root must match reference, including tails');
  }
  check(Object.keys(outputs).length===(fullRange?5:4),'Exact profile output set required');
  let positive=0,misses=0,zero=0,previous=0n,end=0;
  for(let i=0;i<count;i++){
    const v=expected.readFloatLE(i*4);check(Number.isFinite(v)&&(v===-1||v>=0),'Finite canonical roots/misses required');
    positive+=Number(v>0);misses+=Number(v===-1);zero+=Number(v===0);
  }
  const rows=passes.map((row,i)=>{
    const range=i>=startIndex&&i<passes.length-1;
    if(fullRange&&i===beforeIndex+1)check(row.stage==='ranged'&&row.output==='fullRange'&&row.first===0&&row.count===count,'Full-range ABI calibration required');
    else if(range){const n=Math.min(batchSize,count-end);check(row.name==='range-'+(i-startIndex)&&row.stage==='ranged'&&row.output==='ranges'
      &&row.first===end&&row.count===n,'Ranges must partition the entire original order without gaps');end+=n;}
    else{const name=i<warmups?(warmups===1?'warm':'warm-'+i):i===beforeIndex?'before':'after';
      check(row.name===name&&row.stage==='direct'&&row.first===0&&row.count===count
        &&row.output===(warmups>1&&i<warmups?'warm':undefined),'Unchanged full-dispatch calibration required');}
    const start=timing.readBigUInt64LE(i*16),stop=timing.readBigUInt64LE(i*16+8);
    check(stop>=start&&start>=previous,'Ordered GPU pass timestamps required');previous=stop;
    const duration=stop-start;check(duration<=120000000000n,'Pass interval exceeds guarded wall cap');
    if(!range)check(duration>0n,'Full-dispatch calibration is unmeasurable');
    let hits=0;for(let q=row.first;q<row.first+row.count;q++)hits+=Number(expected.readFloatLE(q*4)>0);
    return {name:row.name,first:row.first,count:row.count,hits,gpuMs:duration>0n?Number(duration)/1e6:null,measurable:duration>0n};
  });
  check(end===count,'Incomplete range coverage');
  const span=timing.readBigUInt64LE((passes.length-2)*16+8)-timing.readBigUInt64LE(startIndex*16);
  check(span>0n&&span<=120000000000n,'Range span must be measurable and bounded');
  const ranges=rows.slice(startIndex,-1),measured=ranges.filter(r=>r.measurable),before=rows[beforeIndex].gpuMs,after=rows.at(-1).gpuMs;
  const sum=measured.reduce((s,r)=>s+r.gpuMs,0),rangeSpanMs=Number(span)/1e6;
  const drift=Math.abs(before-after)/((before+after)/2),stable=drift<=.05;
  return {count,positive,misses,zero,exactRoots:true,batchSize,batches:ranges.length,unmeasurableBatches:ranges.length-measured.length,
    fullBeforeMs:before,fullAfterMs:after,fullMeanMs:(before+after)/2,rangeSpanMs,
    warmups,baselineRelativeDrift:drift,baselineDriftLimit:.05,measurementStable:stable,
    ...(fullRange?{fullRangeMs:rows[beforeIndex+1].gpuMs,fullRangeToDirectRatio:stable?rows[beforeIndex+1].gpuMs/((before+after)/2):null}:{}),
    measuredRangeSumMs:sum,rangeSumComplete:measured.length===ranges.length,
    batchingOverheadRatio:stable&&measured.length===ranges.length?sum/((before+after)/2):null,rows,
    rankingValid:stable&&measured.length===ranges.length,
    slowest:stable&&measured.length===ranges.length?measured.toSorted((a,b)=>b.gpuMs-a.gpuMs||a.first-b.first).slice(0,5):[],
    performanceAccepted:false,scope:'Complete retained active-query set from one tile; range profiling changes occupancy/entry ABI, not a frame or causal cost allocation'};
}
