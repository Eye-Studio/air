/** Diagnostic responsiveness observation, never GPU duration or causal proof.
 * Timer activity can itself affect callback delivery; keep cost gates disabled. */
export async function observeQueueHeartbeat({wait,clock=()=>performance.now(),
  schedule=setInterval,cancel=clearInterval}={}){
  if([wait,clock,schedule,cancel].some(fn=>typeof fn!=='function'))throw TypeError('Queue heartbeat dependencies required');
  const start=clock();if(!Number.isFinite(start))throw RangeError('Finite heartbeat clock required');
  let last=start,count=0,maximumGapMs=0,failure=null;
  const observe=()=>{
    const now=clock();
    if(!Number.isFinite(now)||now<last)throw RangeError('Monotonic heartbeat clock required');
    maximumGapMs=Math.max(maximumGapMs,now-last);last=now;
  };
  const timer=schedule(()=>{try{observe();count++;}catch(error){failure??=error;}},1);
  try{
    await wait();observe();if(failure)throw failure;
    return {count,maximumGapMs,waitMs:last-start,requestedIntervalMs:1,
      scope:'Observed host timer gaps during queue wait, not GPU work or scheduling attribution'};
  }finally{cancel(timer);}
}
