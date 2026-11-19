import {createStaticSunShadowPass} from './static-sun-shadow-pass.mjs';
import {selectForestNearCascadeGeometry} from '../engine/render/forest-sun-shadow-focus.mjs';

/** One encoder owns both maps. Far always draws the caller geometry list.
 * Cropping changes the light projection, never the far caster list. Opt-in
 * translated instance offsets travel into far unchanged; camera LOD never
 * filters casters. Near may optionally narrow instanced draws via contiguous
 * firstInstance runs against the same offset buffer (no dynamic rewrite). */
export async function createCascadedSunShadowPass(device,{instanced=false}={}) {
 const far=await createStaticSunShadowPass(device,{resolution:2048,instanced});
 let near;
 try{near=await createStaticSunShadowPass(device,{resolution:1024,instanced});}
 catch(error){await far.dispose();throw error;}
 let pending=null,complete=false,closed=false;
 return {
  beginFrame(){
   if(closed||pending)throw Error('Cascaded Sun shadow closed or pending');
   far.beginFrame();near.beginFrame();complete=false;
  },
  encode(encoder,{geometry,frame,nearFrame=null}={}){
   if(closed||pending)throw Error('Cascaded Sun shadow closed or already encoded');
   pending=encoder;
   const distant=far.encode(encoder,{geometry,frame});
   const nearGeometry=selectForestNearCascadeGeometry(geometry,nearFrame);
   const focused=near.encode(encoder,{geometry:nearGeometry,frame:nearFrame??{...frame,enabled:false}});
   complete=true;
   return Object.freeze({...distant,near:focused});
  },
  afterSubmit(encoder){
   if(!pending||pending!==encoder||!complete)throw Error('Cascaded Sun shadow submission mismatch or incomplete encode');
   const completions=[];
   for(const owner of [far,near]){
    try{completions.push(owner.afterSubmit(encoder));}catch(error){completions.push(Promise.reject(error));}
   }
   pending=null;complete=false;
   return Promise.all(completions);
  },
  discard(encoder){
   if(!pending)return;
   if(pending!==encoder)throw Error('Cascaded Sun shadow discard mismatch');
   far.discard(encoder);near.discard(encoder);pending=null;complete=false;
  },
  async dispose(){
   if(pending)throw Error('Submit/discard cascaded Sun shadow encoder before disposal');
   closed=true;
   const results=await Promise.allSettled([far.dispose(),near.dispose()]);
   const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
   if(errors.length)throw new AggregateError(errors,'Cascaded Sun shadow disposal failed');
  },
 };
}
