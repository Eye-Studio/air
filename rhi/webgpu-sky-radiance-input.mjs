import {describeSkyRadianceField} from '../engine/render/sky-radiance-field-state.mjs';

export function skyRadianceInputLayoutDescriptor(){
 return {entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},
  {binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:80}}]};
}

/** Immutable current-render-origin packet; radius is caller admission policy,
 * NOT a claim that interpolation was certified throughout that spatial ball.
 */
export function packSkyRadianceFieldInput(descriptor,renderOrigin,maxDistance,ready){
 if(typeof ready!=='boolean'||!Number.isFinite(maxDistance)||maxDistance<0||maxDistance>1e6
  ||!Array.isArray(renderOrigin)||renderOrigin.length!==3||!Array.from(renderOrigin).every(Number.isFinite))
  throw TypeError('Invalid sky field input domain/frame');
 const s=describeSkyRadianceField(descriptor)?.snapshot;
 if(ready&&!s)throw Error('Disabled sky field cannot be ready');
 const data=new Float32Array(20);
 if(s){data.set(s.anchor.map((v,i)=>v-renderOrigin[i]));data.set(s.east,4);data.set(s.up,8);data.set(s.north,12);}
 else{data[4]=1;data[9]=1;data[14]=1;}
 data[16]=ready?1:0;data[17]=maxDistance;
 if(!data.every(Number.isFinite))throw RangeError('Sky consumer frame overflows F32');
 return data;
}

/** Stage -> submit -> completion, or stage -> abort before submission.
 * Tickets hold immutable uniforms and the acquired field until the real queue
 * fence. Device-lost rejection quarantines them until device.lost resolves.
 * Capacity failure returns null: caller must use its canonical pass instead.
 */
export function createWebGPUSkyRadianceInput({device,fieldOwner,layout,maxTickets=3}){
 if(!device||typeof device.lost?.then!=='function'||typeof fieldOwner?.acquire!=='function'||!layout)throw TypeError('Sky field input adapters required');
 if(!Number.isSafeInteger(maxTickets)||maxTickets<1||maxTickets>8)throw RangeError('Invalid sky input ticket cap');
 let closed=false,dummy=null,dummyView=null;
 const tickets=new Set(),waiters=new Set(),errors=[];
 const notify=()=>{for(const wake of waiters)wake();waiters.clear();};
 const waitEmpty=async()=>{while(tickets.size)await new Promise(resolve=>waiters.add(resolve));};
 const fallbackView=()=>{
  if(!dummy){
   dummy=device.createTexture({label:'sky-field-unready-placeholder',size:[1,2],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING});
   try{dummyView=dummy.createView();}catch(error){dummy.destroy();dummy=null;throw error;}
  }
  return dummyView;
 };
 return Object.freeze({
  stage({descriptor,renderOrigin,maxDistance=0}){
   if(closed)throw Error('Sky field input disposed');
   if(errors.length||tickets.size>=maxTickets)return null;
   const snapshot=describeSkyRadianceField(descriptor)?.snapshot??descriptor;
   const lease=fieldOwner.acquire(snapshot);let uniform;
   try{
    const configuration=packSkyRadianceFieldInput(snapshot,renderOrigin,maxDistance,!!lease);
    uniform=device.createBuffer({label:'sky-field-consumer-frame',size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(uniform,0,configuration);
    const group=device.createBindGroup({layout,entries:[{binding:0,resource:lease?.resource.view??fallbackView()},
     {binding:1,resource:{buffer:uniform}}]});
    const ticket={state:'staged'};tickets.add(ticket);
    const cleanup=()=>{
     const failures=[];
     try{uniform.destroy();}catch(error){failures.push(error);}
     try{lease?.release();}catch(error){failures.push(error);}
     ticket.state='released';tickets.delete(ticket);errors.push(...failures);notify();
     if(failures.length)throw new AggregateError(failures,'Sky input retirement failed');
    };
    return Object.freeze({bindGroup:group,configuration,ready:!!lease,
     abort(){if(ticket.state!=='staged')throw Error('Only unsubmitted sky inputs may abort');cleanup();},
     submitted(){
      if(ticket.state!=='staged')throw Error('Sky input already submitted/released');ticket.state='submitted';
      const completion=Promise.resolve().then(()=>device.queue.onSubmittedWorkDone()).catch(async error=>{
       errors.push(error);
       // Do not infer that a rejected fence means safe reuse on a live device.
       await device.lost;throw error;
      }).finally(cleanup);
      completion.catch(()=>{});return completion;
     },
    });
   }catch(error){
    const cleanup=[];
    try{uniform?.destroy();}catch(failure){cleanup.push(failure);}
    try{lease?.release();}catch(failure){cleanup.push(failure);}
    if(cleanup.length){errors.push(...cleanup);throw new AggregateError([error,...cleanup],'Sky input staging cleanup failed');}
    throw error;
   }
  },
  status(){return {closed,liveTickets:tickets.size,errors:[...errors]};},
  async dispose(){
   closed=true;await waitEmpty();
   if(dummy){dummy.destroy();dummy=null;dummyView=null;}
   if(errors.length)throw new AggregateError(errors,'Sky input owner failed');
  },
 });
}
