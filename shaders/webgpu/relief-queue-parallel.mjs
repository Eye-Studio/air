/** OFF three-pass atomic controller. Init/process/finalize are separate passes.
 * Same96B cases/work,32B controls,16B ray states. Input/output physically
 * distinct. Bounded CAS failure is conservative UNKNOWN, never dropped clear.
 */
export const reliefQueueParallelWgsl=`
struct QueueCase { ro:vec3f,ray:u32,rd:vec4f,time:vec2f,depth:u32,epoch:u32,bases:vec4u,samples0:vec4f,samples1:vec4f, }
struct QueueWork { data:array<vec4u,5>,state:vec4u, }
struct QueueControl { count:u32,epoch:u32,fault:u32,reserved:u32,dispatch:vec4u, }
struct AtomicControl { words:array<atomic<u32>,8>, }
struct AtomicRay { words:array<atomic<u32>,4>, }
struct QueuePolicy { value:vec4u,limits:vec4f, }
@group(0) @binding(0) var<storage,read> queueIn:array<QueueCase>;
@group(0) @binding(1) var<storage,read> queueWork:array<QueueWork>;
@group(0) @binding(2) var<storage,read_write> queueOut:array<QueueCase>;
@group(0) @binding(3) var<storage,read> queueInput:QueueControl;
@group(0) @binding(4) var<storage,read_write> queueOutput:AtomicControl;
@group(0) @binding(5) var<storage,read_write> queueRays:array<AtomicRay>;
@group(0) @binding(6) var<uniform> queuePolicy:QueuePolicy;
fn queueFinite(x:f32)->bool{return (bitcast<u32>(x)&0x7fffffffu)<0x7f800000u;}
fn queueUnknown(ray:u32){atomicStore(&queueRays[ray].words[2],1u);}
@compute @workgroup_size(1) fn airQueueInit(){
  for(var k=0u;k<8u;k++){atomicStore(&queueOutput.words[k],0u);}
  atomicStore(&queueOutput.words[1],queuePolicy.value.x);
  atomicStore(&queueOutput.words[5],1u);atomicStore(&queueOutput.words[6],1u);
  if(queueInput.epoch!=queuePolicy.value.x||queueInput.fault!=0u||queueInput.reserved!=0u
    ||queueInput.dispatch.x!=(queueInput.count+63u)/64u||any(queueInput.dispatch.yzw!=vec3u(1u,1u,0u))
    ||queueInput.count>arrayLength(&queueIn)||queueInput.count>arrayLength(&queueWork)
    ||queueInput.count>1048576u||arrayLength(&queueOut)>1048576u
    ||queuePolicy.value.y==0u||queuePolicy.value.y>128u||queuePolicy.value.w!=arrayLength(&queueRays)
    ||!queueFinite(queuePolicy.limits.x)||queuePolicy.limits.x<=0.0){atomicStore(&queueOutput.words[2],1u);}
}
fn queueAppend(c:QueueCase,ray:u32){
  var reserved=false;
  for(var attempt=0u;attempt<512u;attempt++){
    let old=atomicLoad(&queueRays[ray].words[0]);if(old>=queuePolicy.value.y){queueUnknown(ray);return;}
    let exchanged=atomicCompareExchangeWeak(&queueRays[ray].words[0],old,old+1u);
    if(exchanged.exchanged){reserved=true;break;}
  }
  if(!reserved){queueUnknown(ray);return;}
  // At most two allocations per admitted input, <=2^21, so this counter
  // cannot overflow. Only the valid prefix is published by finalize.
  let slot=atomicAdd(&queueOutput.words[0],1u);
  if(slot>=arrayLength(&queueOut)){atomicSub(&queueRays[ray].words[0],1u);queueUnknown(ray);return;}
  queueOut[slot]=c;
}
@compute @workgroup_size(64) fn airQueueProcess(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=queueInput.count||i>=arrayLength(&queueIn)||i>=arrayLength(&queueWork)||atomicLoad(&queueOutput.words[2])!=0u){return;}
  let c=queueIn[i];let ray=c.ray;let depth=c.depth;
  if(ray>=arrayLength(&queueRays)){atomicStore(&queueOutput.words[2],1u);return;}
  let used=atomicLoad(&queueRays[ray].words[0]);
  if(c.epoch!=queuePolicy.value.x||atomicLoad(&queueRays[ray].words[3])!=queuePolicy.value.x
    ||used==0u||used>queuePolicy.value.y||!queueFinite(c.time.x)||!queueFinite(c.time.y)||c.time.x<0.0||c.time.x>=c.time.y){queueUnknown(ray);return;}
  let work=queueWork[i];let policy=work.data[4];let flags=work.state.y;let prior=work.state.z;
  let opaque=policy.x==1u&&flags==19u&&prior==2u;let full=policy.x==2u&&flags==31u&&prior==3u;
  let unknown=policy.x==0u&&((prior==0u&&(flags==17u||flags==19u||flags==23u||flags==31u))||(prior==3u&&flags==31u));
  if(work.state.x!=4u||work.state.w!=0u||any(policy.yzw!=vec3u(0u))||!(opaque||full||unknown)){queueUnknown(ray);return;}
  let field=bitcast<vec2f>(work.data[0].xy);
  if((opaque||full)&&(!queueFinite(field.x)||!queueFinite(field.y)||field.x>field.y)){queueUnknown(ray);return;}
  if((opaque||full)&&field.x>0.0){atomicAdd(&queueRays[ray].words[1],1u);return;}
  let mid=c.time.x+(c.time.y-c.time.x)*0.5;
  if(depth>=queuePolicy.value.z||c.time.y-c.time.x<=queuePolicy.limits.x||!queueFinite(mid)||mid<=c.time.x||mid>=c.time.y){queueUnknown(ray);return;}
  var left=c;var right=c;left.time.y=mid;right.time.x=mid;left.depth=depth+1u;right.depth=left.depth;
  queueAppend(left,ray);queueAppend(right,ray);
}
@compute @workgroup_size(1) fn airQueueFinalize(){
  if(atomicLoad(&queueOutput.words[2])!=0u){for(var r=0u;r<arrayLength(&queueRays);r++){queueUnknown(r);}}
  let count=min(atomicLoad(&queueOutput.words[0]),arrayLength(&queueOut));
  atomicStore(&queueOutput.words[0],count);atomicStore(&queueOutput.words[4],(count+63u)/64u);
}
`;
