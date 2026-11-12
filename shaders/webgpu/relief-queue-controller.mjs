/** OFF serialized queue controller. Cases/work are the existing96B ABI;
 * ro.w=ray index bits,time.z=depth bits,time.w=epoch bits. Ray state vec4u:
 * reserved query count, cleared leaf count, UNKNOWN flag, epoch. One invocation
 * owns mutation. Input/output case/control buffers MUST be physically distinct.
 */
export const reliefQueueControllerWgsl=`
struct QueueCase { ro:vec4f,rd:vec4f,time:vec4f,bases:vec4u,samples0:vec4f,samples1:vec4f, }
struct QueueWork { data:array<vec4u,5>,state:vec4u, }
struct QueueControl { count:u32,epoch:u32,fault:u32,reserved:u32,dispatch:vec4u, }
struct QueuePolicy { value:vec4u,limits:vec4f, }
@group(0) @binding(0) var<storage,read> queueIn:array<QueueCase>;
@group(0) @binding(1) var<storage,read> queueWork:array<QueueWork>;
@group(0) @binding(2) var<storage,read_write> queueOut:array<QueueCase>;
@group(0) @binding(3) var<storage,read> queueInput:QueueControl;
@group(0) @binding(4) var<storage,read_write> queueOutput:QueueControl;
@group(0) @binding(5) var<storage,read_write> queueRays:array<vec4u>;
@group(0) @binding(6) var<uniform> queuePolicy:QueuePolicy;
fn queueFinite(x:f32)->bool {return (bitcast<u32>(x)&0x7fffffffu)<0x7f800000u;}
fn queueFailAll(){queueOutput.fault=1u;for(var r=0u;r<arrayLength(&queueRays);r++){queueRays[r].z=1u;}}
fn queueEnqueue(c:QueueCase,ray:u32){
  if(queueRays[ray].x>=queuePolicy.value.y||queueOutput.count>=arrayLength(&queueOut)){
    queueRays[ray].z=1u;return;
  }
  queueOut[queueOutput.count]=c;queueOutput.count++;queueRays[ray].x++;
}
@compute @workgroup_size(1) fn airReliefQueueController(){
  let epoch=queuePolicy.value.x;
  queueOutput=QueueControl(0u,epoch,0u,0u,vec4u(0u,1u,1u,0u));
  if(queueInput.epoch!=epoch||queueInput.fault!=0u||queueInput.reserved!=0u
    ||queueInput.count>arrayLength(&queueIn)||queueInput.count>arrayLength(&queueWork)
    ||queuePolicy.value.y==0u||queuePolicy.value.w!=arrayLength(&queueRays)
    ||!queueFinite(queuePolicy.limits.x)||queuePolicy.limits.x<=0.0){queueFailAll();return;}
  for(var i=0u;i<queueInput.count;i++){
    let c=queueIn[i];let ray=bitcast<u32>(c.ro.w);let depth=bitcast<u32>(c.time.z);
    if(ray>=arrayLength(&queueRays)){queueFailAll();continue;}
    if(bitcast<u32>(c.time.w)!=epoch||queueRays[ray].w!=epoch||queueRays[ray].x==0u
      ||queueRays[ray].x>queuePolicy.value.y||!queueFinite(c.time.x)||!queueFinite(c.time.y)
      ||c.time.x<0.0||c.time.x>=c.time.y){queueRays[ray].z=1u;continue;}
    let work=queueWork[i];let policy=work.data[4];let flags=work.state.y;let prior=work.state.z;
    let opaque=policy.x==1u&&flags==19u&&prior==2u;
    let full=policy.x==2u&&flags==31u&&prior==3u;
    let unknown=policy.x==0u&&((prior==0u&&(flags==17u||flags==19u||flags==23u||flags==31u))||(prior==3u&&flags==31u));
    if(work.state.x!=4u||work.state.w!=0u||any(policy.yzw!=vec3u(0u))||!(opaque||full||unknown)){
      queueRays[ray].z=1u;continue;
    }
    let field=bitcast<vec2f>(work.data[0].xy);
    if((opaque||full)&&(!all(vec2<bool>(queueFinite(field.x),queueFinite(field.y)))||field.x>field.y)){
      queueRays[ray].z=1u;continue;
    }
    if((opaque||full)&&field.x>0.0){queueRays[ray].y++;continue;}
    let mid=c.time.x+(c.time.y-c.time.x)*0.5;
    if(depth>=queuePolicy.value.z||c.time.y-c.time.x<=queuePolicy.limits.x||!queueFinite(mid)||mid<=c.time.x||mid>=c.time.y){queueRays[ray].z=1u;continue;}
    var left=c;var right=c;left.time.y=mid;right.time.x=mid;
    left.time.z=bitcast<f32>(depth+1u);right.time.z=left.time.z;
    queueEnqueue(left,ray);queueEnqueue(right,ray);
  }
  queueOutput.dispatch=vec4u((queueOutput.count+63u)/64u,1u,1u,0u);
}
`;
