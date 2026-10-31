import {createProgressiveCore} from './progressive-core.mjs';

/** Preparation policy only. Negative observations never certify skipped rendering.
 * The host must initialize the full-view opaque fallback until isReady() is true. */
export function createTransmissionPreparation({prepare,signal}) {
  if(typeof prepare!=='function')throw TypeError('Transmission preparation callback required');
  let owner=createProgressiveCore({prepare,signal}),closed=signal?.aborted===true;
  let requestedBy=null,retryJob=null;
  function request(reason='explicit') {
    if(typeof reason!=='string'||!reason.trim())throw TypeError('Transmission request reason required');
    if(!requestedBy)requestedBy=reason;
    return owner.start();
  }
  function observe(visible) {
    if(typeof visible!=='boolean')throw TypeError('Transmission observation must be boolean');
    if(visible)return request('primary-hit');
    // A miss does not change prepared/ready state or any render dispatch.
    return undefined;
  }
  async function retry() {
    if(closed||signal?.aborted)throw Error('Transmission preparation disposed');
    if(retryJob)return retryJob;
    if(owner.getStatus().state!=='error')throw Error('Transmission retry requires failed preparation');
    const previous=owner;
    retryJob=(async()=>{
      await previous.whenIdle();
      if(closed||signal?.aborted)throw Error('Transmission preparation disposed');
      previous.stop();owner=createProgressiveCore({prepare,signal});
      return request('explicit-retry');
    })().finally(()=>{retryJob=null;});
    return retryJob;
  }
  function publish(realSceneFrame) {
    if(typeof realSceneFrame!=='boolean')throw TypeError('Transmission publication requires real-frame status');
    return realSceneFrame&&!closed ? owner.beginFrame() : false;
  }
  async function whenIdle() {
    await Promise.allSettled([owner.whenIdle(),retryJob]);
    await owner.whenIdle();
  }
  function close() {closed=true;owner.stop();return whenIdle();}
  return Object.freeze({request,observe,retry,publish,close,
    isReady:()=>owner.isReady(),
    needsRealFrame:()=>owner.getStatus().state==='prepared',
    whenIdle,
    getStatus(){const status=owner.getStatus();return Object.freeze({
      state:status.state==='preview'?'unrequested':status.state,requestedBy,error:status.error,
      ready:owner.isReady(),fallbackRequired:!owner.isReady()});}});
}
