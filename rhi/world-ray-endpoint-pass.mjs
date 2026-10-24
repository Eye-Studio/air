import {WORLD_RAY_ENDPOINT_BYTES as STRIDE,WORLD_RAY_GPU_REQUEST_BYTES as REQUEST_STRIDE} from '../engine/render/world-ray-endpoint-source.mjs';

let nextOwner=1;
/** Opaque direct-radiance service. Caller owns scene data, submission and fences.
 * This does not certify an outgoing water/glass segment or shade dielectric hits.
 */
export async function createWorldRayEndpointPass(device,{stages,sceneLayout,capacity=64,signal,onCompileEvent,gpuRequests=false,background=false}={}){
  if(typeof background!=='boolean'||background&&(!stages?.background||stages.background.entryPoint!=='worldEndpointBackgroundMain'))throw TypeError('World endpoint background stage required');
  if(typeof gpuRequests!=='boolean'||gpuRequests&&(typeof stages?.ingress?.source!=='string'||!stages.ingress.source.trim()||stages.ingress.entryPoint!=='worldEndpointIngressMain'))throw TypeError('World endpoint GPU ingress stage required');
  if(!Number.isSafeInteger(capacity)||capacity<1||capacity>1048576
    ||capacity*STRIDE>(device.limits?.maxStorageBufferBindingSize??134217728)
    ||capacity*STRIDE>(device.limits?.maxBufferSize??268435456)
    ||Math.ceil(capacity/64)>(device.limits?.maxComputeWorkgroupsPerDimension??65535))throw RangeError('World endpoint capacity');
  const descriptions=[stages?.geometry,...(stages?.opaque??[]),...(background?[stages.background]:[])];
  if(!stages?.geometry||!Array.isArray(stages.opaque)||!stages.opaque.length
    ||descriptions.some(d=>typeof d?.source!=='string'||!d.source.trim()||typeof d.entryPoint!=='string'))throw TypeError('World endpoint stages required');
  if(nextOwner>0xffffffff)throw Error('World endpoint owner exhausted');
  const owner=nextOwner++,pipelines=[];
  const checkSignal=()=>{if(signal?.aborted)throw signal.reason??Error('World endpoint cancelled');};
  checkSignal();
  const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:STRIDE}}]});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[sceneLayout,layout]});
  async function compile(d,pipelineLayout,passId){
    checkSignal();const startedAtMs=performance.now();
    const report=(state,error)=>{try{onCompileEvent?.({passId,stage:'pipeline',state,startedAtMs,
      timestampMs:performance.now(),elapsedMs:performance.now()-startedAtMs,...(error?{error:String(error.message??error)}:{})})?.catch?.(()=>{});}catch{}};
    report('running');device.pushErrorScope('validation');let pending;
    try{pending=device.createComputePipelineAsync({label:passId,layout:pipelineLayout,
      compute:{module:device.createShaderModule({label:passId,code:d.source}),entryPoint:d.entryPoint}});}
    catch(error){await Promise.allSettled([pending,device.popErrorScope()]);report('error',error);throw error;}
    const results=await Promise.allSettled([pending,device.popErrorScope()]);
    const rejected=results.find(r=>r.status==='rejected');
    const error=rejected?(rejected.reason||Error('World endpoint compilation rejected without a reason')):results[1].value;
    if(rejected||error){report('error',error);throw error;}
    report('ready');checkSignal();return results[0].value;
  }
  // Sequential compilation avoids another burst of simultaneous driver jobs.
  for(const [index,d] of descriptions.entries())pipelines.push(await compile(d,pipelineLayout,`worldEndpoint-${d.id??(index===0?'geometry':index)}`));
  let ingressPipeline,ingressLayout,ingressFrame;
  if(gpuRequests){
    ingressLayout=device.createBindGroupLayout({entries:[
      {binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:REQUEST_STRIDE}},
      {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:32}},
    ]});
    ingressPipeline=await compile(stages.ingress,device.createPipelineLayout({bindGroupLayouts:[ingressLayout,layout]}),'worldEndpoint-ingress');
  }
  let buffer;device.pushErrorScope('validation');
  try{buffer=device.createBuffer({label:'world endpoint records',size:capacity*STRIDE,usage:128|8|4});
    if(gpuRequests)ingressFrame=device.createBuffer({label:'world endpoint ingress frame',size:32,usage:64|8});}
  catch(error){try{await device.popErrorScope();}catch{}buffer?.destroy();ingressFrame?.destroy();throw error;}
  try{const error=await device.popErrorScope();if(error)throw error;checkSignal();}
  catch(error){buffer?.destroy();ingressFrame?.destroy();throw error;}
  let active=null,serial=0,closed=false,lost=false,disposal=null;
  const records=new WeakMap();
  if(device.lost)Promise.resolve(device.lost).then(()=>{lost=true;closed=true;},()=>{});
  const record=token=>{const r=records.get(token);if(!r||r!==active)throw Error('Foreign/stale world endpoint lease');return r;};
  const check=()=>{checkSignal();if(closed||active)throw Error('World endpoint busy or closed');};
  function encodeBatch(encoder,{sceneBindGroup,rays,requestOwner,requestToken,readback=false}={}){
    check();
    let request;
    if(requestOwner!==undefined){
      if(!gpuRequests||rays!==undefined||typeof requestOwner?.getBinding!=='function')throw TypeError('World endpoint GPU request owner required');
      request=requestOwner.getBinding(encoder,requestToken);
      if(!request?.buffer||![request.owner,request.serial,request.count].every(n=>Number.isSafeInteger(n)&&n>0&&n<=0xffffffff)
        ||request.count>capacity||request.size!==request.count*REQUEST_STRIDE||!Number.isSafeInteger(request.buffer.size)||request.buffer.size<request.size)throw RangeError('World endpoint GPU request binding');
    }
    const count=request?request.count:rays?.length;
    if(typeof readback!=='boolean'||!request&&(!Array.isArray(rays)||!count||count>capacity))throw RangeError('World endpoint batch');
    if(!sceneBindGroup)throw TypeError('World endpoint scene binding required');
    if(serial===0xffffffff)throw Error('World endpoint serial exhausted');
    const bytes=request?null:new Float32Array(count*STRIDE/4),words=bytes?new Uint32Array(bytes.buffer):null,tags=[];
    for(const [i,ray] of (rays??[]).entries()){
      const origin=Array.from(ray?.origin??[]),direction=Array.from(ray?.direction??[]),limit=ray?.maxDistance,tag=ray?.tag??i;
      const packed=direction.map(Math.fround);
      if(origin.length!==3||direction.length!==3||![...origin,...direction,limit].every(v=>typeof v==='number'&&Number.isFinite(v)&&Number.isFinite(Math.fround(v)))
        ||!(Math.fround(limit)>0)||Math.abs(Math.hypot(...packed)-1)>1e-5
        ||!Number.isSafeInteger(tag)||tag<0||tag>0xffffffff)throw RangeError('World endpoint finite unit ray/tag');
      bytes.set([...origin,0,...packed,limit],i*44);words.set([tag,serial+1,i+1,owner],i*44+40);tags.push(tag);
    }
    if(request)for(let i=0;i<count;i++)tags.push(i);
    const token=Object.freeze({owner,serial:++serial,count});
    const r={token,encoder,phase:'encoding',readback,staging:null,tags};records.set(token,r);active=r;
    try{
      const size=count*STRIDE;
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer,size}}]});
      if(request){
        device.queue.writeBuffer(ingressFrame,0,Uint32Array.of(request.owner,request.serial,0,0,owner,token.serial,count,0));
        const input=device.createBindGroup({layout:ingressLayout,entries:[
          {binding:0,resource:{buffer:request.buffer,size:request.size}},
          {binding:1,resource:{buffer:ingressFrame,size:32}},
        ]});
        const pass=encoder.beginComputePass({label:'world endpoint GPU ingress'});
        try{pass.setPipeline(ingressPipeline);pass.setBindGroup(0,input);pass.setBindGroup(1,group);pass.dispatchWorkgroups(Math.ceil(count/64));}
        finally{pass.end();}
      }else device.queue.writeBuffer(buffer,0,bytes);
      for(const [i,pipeline] of pipelines.entries()){
        const pass=encoder.beginComputePass({label:`world endpoint ${descriptions[i].id??i}`});
        try{pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);pass.dispatchWorkgroups(Math.ceil(count/64));}
        finally{pass.end();}
      }
      if(readback){r.staging=device.createBuffer({label:'world endpoint readback',size,usage:1|8});
        encoder.copyBufferToBuffer(buffer,0,r.staging,0,size);}
      r.phase='encoded';return token;
    }catch(error){r.phase='failed';closed=true;throw error;}
  }
  function getBinding(encoder,token){
    const r=record(token);if(r.phase!=='encoded'||r.encoder!==encoder)throw Error('World endpoint not encoded on this encoder');
    return Object.freeze({buffer,size:token.count*STRIDE,owner,serial:token.serial,count:token.count});
  }
  function submitted(token,{validation,done}={}){
    const r=record(token);
    if(r.phase!=='encoded'||![validation,done].every(p=>p&&typeof p.then==='function'))throw Error('World endpoint requires validation and fence');
    r.phase='submitted';
    r.completion=Promise.allSettled([validation,done]).then(([check,fence])=>{
      const rejected=fence.status==='rejected'?fence:check.status==='rejected'?check:null;
      const error=rejected?(rejected.reason||Error('World endpoint retirement rejected without a reason')):check.value;
      if(rejected||error||lost){r.phase='retirement-failed';throw error??Error('World endpoint device lost');}
      r.phase='complete';if(!r.readback)active=null;
    });
    r.completion.catch(()=>{});return r.completion;
  }
  function read(token){
    if(closed)throw Error('World endpoint closed to new reads');
    const r=record(token);if(!r.readback||!r.completion||r.reading)throw Error('World endpoint read requires submitted readback');
    r.reading=true;
    r.readPromise=(async()=>{let mapped=false;
      try{
        await r.completion;await r.staging.mapAsync(1);mapped=true;
        const raw=r.staging.getMappedRange().slice(0),f=new Float32Array(raw),u=new Uint32Array(raw),out=[];
        for(let i=0;i<token.count;i++){
          const at=i*44;
          if(u[at+40]!==r.tags[i]||u[at+41]!==token.serial||u[at+42]!==i+1||u[at+43]!==owner)throw Error('World endpoint result identity changed');
          const radiance=Array.from(f.subarray(at+36,at+39));
          if((u[at+32]===1||(background&&u[at+32]===7))&&radiance.some(v=>!Number.isFinite(v)||v<0))throw Error('World endpoint invalid accepted radiance');
          out.push(Object.freeze({status:u[at+32],flags:u[at+33],surfaceId:u[at+34],sphereId:f[at+35],
            origin:Object.freeze(Array.from(f.subarray(at,at+3))),direction:Object.freeze(Array.from(f.subarray(at+4,at+7))),
            distance:f[at+8],normal:Object.freeze(Array.from(f.subarray(at+12,at+15))),
            radiance:Object.freeze(radiance),tag:r.tags[i]}));
        }
        return Object.freeze(out);
      }finally{
        if(mapped)r.staging.unmap();
        if(r.phase==='complete'){r.staging.destroy();r.staging=null;active=null;}r.reading=false;
      }
    })();return r.readPromise;
  }
  function abandon(token,encoder){const r=record(token);
    if(r.phase!=='encoded'||encoder!==r.encoder)throw Error('World endpoint abandonment requires original unsubmitted encoder');
    r.staging?.destroy();r.staging=null;r.phase='abandoned';active=null;
  }
  function releaseRejected(token,{done}={}){
    const r=record(token);if(r.phase!=='retirement-failed'||!done||typeof done.then!=='function')throw Error('World endpoint rejected cleanup requires fresh fence');
    r.phase='releasing';
    r.cleanupPromise=(async()=>{try{await done;if(r.readPromise)await r.readPromise.catch(()=>{});
      r.staging?.destroy();r.staging=null;r.phase='rejected';active=null;
    }catch(error){r.phase='retirement-failed';throw error;}})();return r.cleanupPromise;
  }
  function dispose(){
    closed=true;if(disposal)return disposal;
    disposal=(async()=>{
      const r=active;if(r?.completion)await r.completion.catch(()=>{});if(r?.readPromise)await r.readPromise.catch(()=>{});
      if(r?.cleanupPromise)await r.cleanupPromise.catch(()=>{});
      if(!lost)await device.queue.onSubmittedWorkDone();
      r?.staging?.destroy();if(r)r.staging=null;buffer?.destroy();buffer=null;ingressFrame?.destroy();ingressFrame=null;active=null;
    })();
    const job=disposal;job.catch(()=>{if(disposal===job)disposal=null;});return job;
  }
  return Object.freeze({encode:(encoder,options)=>{if(options?.requestOwner!==undefined||options?.requestToken!==undefined)throw TypeError('Use world endpoint encodeGpu for GPU requests');return encodeBatch(encoder,options);},
    encodeGpu:(encoder,options)=>{if(!options?.requestOwner)throw TypeError('World endpoint GPU request owner required');return encodeBatch(encoder,options);},
    getBinding,submitted,read,abandon,releaseRejected,dispose,
    getState:()=>Object.freeze({closed,busy:!!active,phase:active?.phase??'idle'})});
}
