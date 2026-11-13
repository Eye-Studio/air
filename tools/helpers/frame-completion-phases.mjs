/** Host-observed waits only: queue completion latency includes driver/host
 * scheduling and must not be labelled GPU execution time. Legacy fencedMs
 * remains the whole interval, including the event-loop yield and diagnostics. */
export async function measureFrameCompletion({start,submitMs,clock,waitMapped,waitQueue,yieldTurn,afterSubmit}={}){
  if(!Number.isFinite(start)||!Number.isFinite(submitMs)||submitMs<0||typeof clock!=='function'
    ||[waitMapped,waitQueue,yieldTurn,afterSubmit].some(fn=>typeof fn!=='function'))
    throw TypeError('Explicit frame completion clock and stages required');
  const stamps=[clock()];
  for(const stage of [waitMapped,waitQueue,yieldTurn,afterSubmit]){
    await stage();stamps.push(clock());
  }
  if(stamps.some((v,i)=>!Number.isFinite(v)||v<start||(i>0&&v<stamps[i-1])))
    throw RangeError('Monotonic frame completion clock required');
  return {submitMs,fencedMs:stamps[4]-start,completionPhases:{
    mappedWaitMs:stamps[1]-stamps[0],queueWaitMs:stamps[2]-stamps[1],
    eventLoopYieldMs:stamps[3]-stamps[2],diagnosticMs:stamps[4]-stamps[3],
    queueObservedAtMs:stamps[2]-start,
  }};
}
