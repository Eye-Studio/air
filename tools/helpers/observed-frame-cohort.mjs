import {startGpuClockObserver} from '../gpu-clock-observer.mjs';

const scope='Host receipt-clock correlation only; not causality or performance acceptance';

/** Optional passive telemetry. No observer/process is started on the disabled path. */
export async function captureObservedFrames({count,draw,observe=false,
  startObserver=startGpuClockObserver,now=()=>performance.now()}={}){
  if(!Number.isInteger(count)||count<1||count>1024)throw RangeError('Frame count must be in [1,1024]');
  if(typeof draw!=='function')throw TypeError('draw function required');
  if(typeof observe!=='boolean')throw TypeError('Boolean observe required');
  if(!observe){for(let index=0;index<count;index++)await draw();return null;}
  if(typeof startObserver!=='function'||typeof now!=='function')throw TypeError('Observer and clock functions required');
  const frames=[],cleanupErrors=[];let observer,clockObservation=null,error,failed=false,failedFrame,last;
  const clock=()=>{
    const value=now();
    if(!Number.isFinite(value)||(last!==undefined&&value<last))throw RangeError('Finite monotonic host clock required');
    last=value;return value;
  };
  try{
    observer=await startObserver({now});
    if(typeof observer?.stop!=='function')throw TypeError('Observer stop function required');
    for(let index=0;index<count;index++){
      failedFrame={index,phase:'hostStart'};
      const hostStartMs=clock();failedFrame={index,hostStartMs,phase:'draw'};
      await draw();failedFrame.phase='hostEnd';
      const hostEndMs=clock();frames.push({index,hostStartMs,hostEndMs});failedFrame=undefined;
    }
  }catch(cause){error=cause;failed=true;}
  finally{
    if(typeof observer?.stop==='function'){
      try{clockObservation=await observer.stop();}
      catch(cause){if(failed)cleanupErrors.push(cause);else{error=cause;failed=true;}}
    }
  }
  const observation={diagnosticOnly:true,frames,clockObservation,scope,
    ...(failedFrame?{failedFrame:{...failedFrame,error:String(error)}}:{}),
    ...(cleanupErrors.length?{cleanupErrors:cleanupErrors.map(String)}:{})};
  if(failed){
    // Preserve Error identity/stack, including when stop also fails. A primitive
    // or non-extensible throw needs a wrapper carrying the original as cause.
    if((typeof error==='object'&&error!==null)||typeof error==='function'){
      let attached=false;
      try{Object.defineProperty(error,'cohortObservation',{value:observation,configurable:true});attached=true;}catch{}
      if(attached)throw error;
    }
    const wrapped=new Error('Observed frame cohort failed',{cause:error});wrapped.cohortObservation=observation;throw wrapped;
  }
  return observation;
}
