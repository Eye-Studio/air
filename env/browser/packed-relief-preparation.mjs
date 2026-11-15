import {createPackedReliefPreparationOwner} from '../../engine/world/packed-relief-preparation-owner.mjs';

/** Explicit opt-in browser host. Does not register itself with any scene. */
export function createBrowserPackedReliefPreparation(options={}){
  return createPackedReliefPreparationOwner({...options,createWorker:()=>new Worker(
    new URL('./packed-relief-preparation-worker.mjs',import.meta.url),{type:'module',name:'air-relief-preparation'})});
}
