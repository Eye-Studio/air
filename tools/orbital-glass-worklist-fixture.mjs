import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {orbitalGlassWorklistWGSL,ORBITAL_GLASS_QUEUE_ABI} from '../shaders/webgpu/orbital-glass-worklist.mjs';
import {orbitalGlassPaneCases} from './orbital-glass-pane-fixture.mjs';
import {referenceOrbitalShellBoundary as boundary} from './orbital-shell-reference.mjs';
import {referenceDielectricInterface as optical} from './dielectric-interface-reference.mjs';

const incoming=[.2,.4,.8].map(Math.fround),zero=()=>[0,0,0];
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const mul=(a,b)=>a.map((v,i)=>v*(Array.isArray(b)?b[i]:b));
const packet=(origin,direction,flux,geometricPath,opticalPath,kind=0,tag=0,parameter=0)=>
  ({origin,direction,flux,geometricPath,opticalPath,kind,tag,parameter});

export function referenceOrbitalQueue(c,scenario){
  const absorption=scenario===6?[.1,1,3].map(Math.fround):zero();
  const beer=c.hit.t===0?[1,1,1]:absorption.map(v=>Math.exp(-v*c.hit.t));
  const r=mul(incoming,c.reflected),t=mul(mul(incoming,c.transmitted),beer);
  let pending=mul(mul(incoming,c.pending),beer);
  let absorbed=mul(mul(incoming,1-c.reflected),beer.map(v=>1-v));
  let packets=[packet(c.point,c.entry.reflected,r,7,11),
    packet(c.hit.point,c.exit.transmitted,t,7+c.hit.t,11+1.5*c.hit.t)];
  let point=c.hit.point,geometric=7+c.hit.t,opticalPath=11+1.5*c.hit.t;
  let pendingDirection=c.exit.reflected,feature=c.next,batch=[];
  let state=1,events=0,delivered=zero(),count=2,drain1=0,drain2=0;
  if(scenario===2)count=4;
  if(scenario===9){count=5;state=2;}
  if(scenario===3){batch=packets;delivered=add(r,t);packets=[];count=0;drain1=2;}
  if(scenario===5||scenario===10)state=2;
  if(scenario===7){batch=packets;delivered=add(r,t);packets=[];count=0;drain1=4;}
  if([1,4,6,7,8].includes(scenario)){
    const target=c.feature;
    const hit=boundary({origin:c.hit.point,direction:c.exit.reflected,majorRadius:6571000,
      radius:Math.fround(target===1?125:125+.08),feature:target===1?'inner':'outer',tMin:0,tMax:.5});
    if(!hit)throw Error('independent queue root missing');
    const distance=scenario===4?Math.fround(.01):hit.t;
    const surviving=mul(pending,absorption.map(v=>Math.exp(-v*distance)));
    absorbed=add(absorbed,pending.map((v,i)=>v-surviving[i]));
    geometric+=distance;opticalPath+=1.5*distance;events=1;
    if(scenario===4){
      packets.push(packet(c.hit.point,c.exit.reflected,surviving,geometric,opticalPath,1,77,Math.fround(.01)));
      pending=zero();state=0;
      point=c.hit.point.map((v,i)=>v+c.exit.reflected[i]*distance);
    }else{
      const sample=optical({direction:c.exit.reflected,normal:hit.normal.map(v=>-v),etaIncident:1.5,etaTransmitted:1});
      packets.push(packet(hit.point,sample.transmitted,mul(surviving,sample.transmittance),geometric,opticalPath));
      pending=mul(surviving,sample.fresnel);point=hit.point;
      pendingDirection=sample.reflected;feature=target;
      if(scenario===8)state=2;
    }
    count=packets.length;
  }
  const last=count>0&&count<=4&&packets.length===count?packets.at(-1):null;
  const p=last??packet(zero(),zero(),zero(),0,0);
  const a=batch[0]??packet(zero(),zero(),zero(),0,0),b=batch[1]??packet(zero(),zero(),zero(),0,0);
  const queued=packets.reduce((sum,p)=>add(sum,p.flux),zero());
  return {state,count,events,drain1,drain2,pending,absorbed,delivered,queued,point,geometric,opticalPath,last:p,
    values:[[state,count,events,drain1*10+drain2],
      [...mul(pending,.01),0],[...mul(absorbed,.01),1],[...mul(delivered,.01),1],
      [p.kind,p.tag,p.parameter,p.opticalPath*.01],[...mul(p.origin,.01),p.geometricPath*.01],
      [...p.direction,scenario===10?0:1],[...mul(p.flux,.01),1],[...mul(point,.01),geometric*.01],
      [...mul(a.origin,.01),a.geometricPath*.01],[...a.direction,a.opticalPath*.01],
      [...mul(a.flux,.01),a.parameter],[...mul(b.origin,.01),b.geometricPath*.01],
      [...b.direction,b.opticalPath*.01],[...mul(b.flux,.01),drain1],
      [a.kind,a.tag,a.parameter,a.opticalPath*.01],[...pendingDirection,feature]]};
}

export function buildOrbitalQueueFixture({negative=false,deliveryNegative=false,geometrySet=0}={}){
  if(typeof negative!=='boolean'||typeof deliveryNegative!=='boolean'||negative&&deliveryNegative
      ||![0,1].includes(geometrySet))throw TypeError('queue fixture options');
  const inputs=[],expected=[],names=[];
  const authored=orbitalGlassPaneCases();
  const cases=(geometrySet===0?[0,11]:[1,6]).map(i=>authored[i]);
  for(const c of cases)for(let scenario=0;scenario<11;scenario++){
    const r=referenceOrbitalQueue(c,scenario);
    r.values.forEach((value,kind)=>{
      const row=Array(88).fill(0);
      row.splice(0,20,...c.point,.002,...c.direction,c.feature,6571000,125,Math.fround(.08),1.5,
        scenario,kind,0,0,...value);
      inputs.push(...row.map(Math.fround));expected.push(value);names.push(`${c.name}/${scenario}/${kind}`);
    });
  }
  const marker='  if ((*queue).state!=ORBITAL_GLASS_QUEUE_INTERNAL || (*queue).count>=4u) {return false;}';
  if(orbitalGlassWorklistWGSL.split(marker).length!==2)throw Error('queue capacity negative seam changed');
  let source=negative?orbitalGlassWorklistWGSL.replace(marker,
    '  if ((*queue).count>=4u) {(*queue).pendingFlux=vec3f(0.0); return false;}\n'+marker):orbitalGlassWorklistWGSL;
  if(deliveryNegative){
    const seam='  (*queue).count=0u;\n  return batch;';
    if(source.split(seam).length!==2)throw Error('batch delivery negative seam changed');
    source=source.replace(seam,'  (*queue).count=0u;\n  for(var i=0u;i<batch.count;i++){batch.packets[i].flux=vec3f(0.0);}\n  return batch;');
  }
  const shader=`
struct Case {p:vec4f,d:vec4f,g:vec4f,mode:vec4f,expected:vec4f,pad:array<vec4f,17>,}
@group(0) @binding(0) var<storage,read> cases:array<Case>;
struct Slot {queue:OrbitalGlassQueue,batch:OrbitalGlassBatch,retained:u32,}
@group(0) @binding(1) var<storage,read_write> records:array<Slot>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
${source}
fn samePending(a:OrbitalGlassQueue,b:OrbitalGlassQueue)->bool {
  return all(a.origin==b.origin)&&all(a.direction==b.direction)&&all(a.pendingFlux==b.pendingFlux)
    &&a.feature==b.feature&&a.pendingMedium==b.pendingMedium&&a.error==b.error;
}
@compute @workgroup_size(64) fn seed(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}let c=cases[id.x];
  let incoming=vec3f(.2,.4,.8);
  var absorption=vec3f(0.0); if(c.mode.x==6.0){absorption=vec3f(.1,1,3);}
  var q=orbitalGlassQueueSeed(c.p.xyz,c.d.xyz,u32(c.d.w),c.g.x,c.g.y,c.g.z,c.p.w,
    1.0,c.g.w,incoming,absorption,7.0,11.0);
  if(c.mode.x==2.0||c.mode.x==7.0){q.count=4u;}
  if(c.mode.x==9.0){q.count=5u;}
  if(c.mode.x==10.0){q.pendingMedium=0u;}
  var emptyBatch:OrbitalGlassBatch;
  records[id.x].queue=q;records[id.x].batch=emptyBatch;records[id.x].retained=1u;
}
@compute @workgroup_size(64) fn expand(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}let c=cases[id.x];
  var q=records[id.x].queue;
  let before=q;
  var retained=true;
  var absorption=vec3f(0.0);if(c.mode.x==6.0){absorption=vec3f(.1,1,3);}
  var drain1=0u;var drain2=0u;
  if(c.mode.x==7.0){
    records[id.x].batch=orbitalGlassQueueDrain(&q);
    drain1=records[id.x].batch.count;
    drain2=orbitalGlassQueueDrain(&q).count;
    retained=samePending(before,q);
  }
  if(c.mode.x==9.0){drain1=orbitalGlassQueueDrain(&q).count;}
  if(c.mode.x==1.0||c.mode.x==2.0||c.mode.x==4.0||c.mode.x==5.0||c.mode.x==6.0||c.mode.x==7.0||c.mode.x==8.0||c.mode.x==10.0){
    var opaqueT=-1.0;if(c.mode.x==4.0){opaqueT=.01;}if(c.mode.x==5.0){opaqueT=-2.0;}
    let pendingBefore=q;
    let expectedEvent=orbitalGlassInternalEvent(q.origin,q.direction,q.feature,c.g.x,c.g.y,c.g.z,q.error,
      q.pendingFlux,c.g.w,1.0,absorption,opaqueT,0.0);
    let advanced=orbitalGlassQueueAdvance(&q,c.g.x,c.g.y,c.g.z,c.g.w,1.0,absorption,opaqueT,0.0,77u);
    if(!advanced){retained=retained&&samePending(pendingBefore,q);}
    else{retained=retained&&abs(q.error-expectedEvent.error)<=1e-8;}
    if(c.mode.x==8.0){
      let pendingAfter=q;
      let again=orbitalGlassQueueAdvance(&q,c.g.x,c.g.y,c.g.z,c.g.w,1.0,absorption,-1.0,0.0,77u);
      retained=retained&&samePending(pendingAfter,q);
    }
  }
  q.reserved=drain1*10u+drain2;
  records[id.x].queue=q;records[id.x].retained=select(0u,1u,retained);
}
@compute @workgroup_size(64) fn lighting(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}let c=cases[id.x];
  if(c.mode.x==3.0){
    var q=records[id.x].queue;let before=q;
    let first=orbitalGlassQueueDrain(&q);let second=orbitalGlassQueueDrain(&q);
    q.reserved=first.count*10u+second.count;records[id.x].queue=q;
    records[id.x].batch=first;records[id.x].retained=select(0u,1u,samePending(before,q));
  }
}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}let c=cases[id.x];let incoming=vec3f(.2,.4,.8);
  let stored=records[id.x].queue;let batch=records[id.x].batch;
  var total=stored.pendingFlux+stored.absorbedFlux+stored.deliveredFlux;
  for(var i=0u;i<min(stored.count,4u);i++){total+=stored.packets[i].flux;}
  let error=abs(total-incoming);
  var last:OrbitalGlassPacket;
  if(stored.count>0u&&stored.count<=4u){last=stored.packets[stored.count-1u];}
  var value=vec4f(f32(stored.state),f32(stored.count),f32(stored.events),f32(stored.reserved));
  if(c.mode.y==1.0){value=vec4f(stored.pendingFlux*.01,max(error.x,max(error.y,error.z)));}
  if(c.mode.y==2.0){value=vec4f(stored.absorbedFlux*.01,select(0.0,1.0,arrayLength(&records)==arrayLength(&cases)*816u/640u));}
  if(c.mode.y==3.0){value=vec4f(stored.deliveredFlux*.01,1.0);}
  if(c.mode.y==4.0){value=vec4f(f32(last.kind),f32(last.opaqueTag),last.parameter,last.opticalPath*.01);}
  if(c.mode.y==5.0){value=vec4f(last.origin*.01,last.geometricPath*.01);}
  if(c.mode.y==6.0){value=vec4f(last.direction,f32(stored.pendingMedium));}
  if(c.mode.y==7.0){value=vec4f(last.flux*.01,f32(records[id.x].retained));}
  if(c.mode.y==8.0){value=vec4f(stored.origin*.01,stored.geometricPath*.01);}
  var a:OrbitalGlassPacket;var b:OrbitalGlassPacket;
  if(batch.count>0u){a=batch.packets[0];}if(batch.count>1u){b=batch.packets[1];}
  if(c.mode.y==9.0){value=vec4f(a.origin*.01,a.geometricPath*.01);}
  if(c.mode.y==10.0){value=vec4f(a.direction,a.opticalPath*.01);}
  if(c.mode.y==11.0){value=vec4f(a.flux*.01,a.parameter);}
  if(c.mode.y==12.0){value=vec4f(b.origin*.01,b.geometricPath*.01);}
  if(c.mode.y==13.0){value=vec4f(b.direction,b.opticalPath*.01);}
  if(c.mode.y==14.0){value=vec4f(b.flux*.01,f32(batch.count));}
  if(c.mode.y==15.0){value=vec4f(f32(a.kind),f32(a.opaqueTag),a.parameter,a.opticalPath*.01);}
  if(c.mode.y==16.0){value=vec4f(stored.direction,f32(stored.feature));}
  outputs[2u*id.x+1u]=value;
}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}outputs[2u*id.x]=cases[id.x].expected;
}`;
  return {format:'direct-continuation-probe-v2',input_stride:352,record_stride:816,shader,inputs,expected,names,negative,deliveryNegative,geometrySet,
    queueABI:ORBITAL_GLASS_QUEUE_ABI,scope:'Single-owner actual GPU storage queue/ownership and first pending event; not an active renderer or full scene/FPS test.'};
}

export function verifyOrbitalQueueReadback(readback,{geometrySet=0}={}){
  const f=buildOrbitalQueueFixture({geometrySet});
  if(JSON.stringify(f.names)!==JSON.stringify(readback.names)||readback.actual?.length!==f.names.length*2)
    throw Error('queue readback shape/names');
  let maxFluxError=0,maxEnergyError=0,maxPointError=0,maxPathError=0;
  const compare=(a,b,limit,name)=>{
    if(!Number.isFinite(a)||Math.abs(a-b)>limit)throw Error(`queue ${name}: ${a} != ${b}, limit ${limit}`);
    return Math.abs(a-b);
  };
  for(let i=0;i<f.names.length;i++){
    const kind=i%17,a=readback.actual[2*i+1],e=f.expected[i];
    if(!Array.isArray(a)||a.length!==4)throw Error('queue readback row');
    for(let j=0;j<4;j++){
      if(([1,2,3,7,11,14].includes(kind))&&j<3)
        maxFluxError=Math.max(maxFluxError,compare(a[j]*100,e[j]*100,1e-4,'flux'));
      else if(kind===1&&j===3)maxEnergyError=Math.max(maxEnergyError,compare(a[j],0,2e-7,'energy'));
      else if([5,8,9,12].includes(kind)&&j<3)
        maxPointError=Math.max(maxPointError,compare(a[j]*100,e[j]*100,1e-4,'point'));
      else if([4,5,8,9,10,12,13,15].includes(kind)&&j===3)
        maxPathError=Math.max(maxPathError,compare(a[j]*100,e[j]*100,2e-4,'path'));
      else if([6,10,13,16].includes(kind)&&j<3)compare(a[j],e[j],3e-6,'direction');
      else compare(a[j],e[j],kind===4&&j===2?1e-7:0,'metadata');
    }
  }
  return {rows:f.names.length,maxFluxError,maxEnergyError,maxPointError,maxPathError,
    limits:{flux:1e-4,energy:2e-7,pointMetres:1e-4,pathMetres:2e-4,direction:3e-6}};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [output,...flags]=process.argv.slice(2);
  if(!output||flags.some(f=>!['--overflow-negative','--erase-batch-negative','--geometry-set=1'].includes(f)))
    throw Error('Usage: orbital-glass-worklist-fixture.mjs <fresh.json> [--overflow-negative|--erase-batch-negative] [--geometry-set=1]');
  const f=buildOrbitalQueueFixture({negative:flags.includes('--overflow-negative'),deliveryNegative:flags.includes('--erase-batch-negative'),
    geometrySet:flags.includes('--geometry-set=1')?1:0});writeFileSync(resolve(output),JSON.stringify(f),{flag:'wx'});
  console.log(JSON.stringify({rows:f.names.length,negative:f.negative}));
}
