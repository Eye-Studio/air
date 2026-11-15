import {preparePackedReliefRequest,packedReliefResultTransfers} from '../../engine/world/packed-relief-preparation.mjs';

self.addEventListener('message',event=>{
  try{
    const reply=preparePackedReliefRequest(event.data);
    self.postMessage(reply,packedReliefResultTransfers(reply));
  }catch(error){
    self.postMessage({generation:event.data?.generation,error:String(error?.message??error).slice(0,256)});
  }
});
