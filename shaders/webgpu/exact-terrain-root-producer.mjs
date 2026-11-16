import {createReliefRootContinuationWGSL} from './relief-root-continuation.mjs';
import {assembleBodyQueryModule} from './body-query-stage.mjs';

export const EXACT_TERRAIN_PRODUCER_ABI=Object.freeze({recordBytes:112,ledgerBytes:32,paramsBytes:32,chunkSteps:1024});

/** OFF cold fill. Caller clears the ledger, pins source/uniform resources and
 * rejects incomplete/overflow/invalid publication after the submitted fence. */
export function createExactTerrainRootProducer(source,selector,groups){
  if(typeof source!=='string'||!selector?.functionRange)throw TypeError('Canonical primary source required');
  const body=selector.functionRange(source,'intersectGravityBodyHit').text;
  if(!body.includes('intersectGlobalRelief(ro, rd, 0.01, 1.0e12)'))throw Error('Canonical planetary root range required');
  const continued=createReliefRootContinuationWGSL(source,selector.functionRange);
  const shared=`
struct ExactTerrainRecord { pixel:vec4u,root:ReliefRootState, }
struct ExactTerrainLedger {
 initialized:atomic<u32>,completed:atomic<u32>,pending:atomic<u32>,invalid:atomic<u32>,
 overflow:atomic<u32>,count:atomic<u32>,epoch:atomic<u32>,view:atomic<u32>,
}
struct ExactTerrainParams { extent:vec4u,viewport:vec4u, }
@group(3) @binding(0) var exactTerrainTarget:texture_storage_2d<rgba32uint,write>;
@group(3) @binding(1) var<storage,read_write> exactTerrainQueue:array<ExactTerrainRecord>;
@group(3) @binding(2) var<storage,read_write> exactTerrainLedger:ExactTerrainLedger;
@group(3) @binding(3) var<uniform> exactTerrainParams:ExactTerrainParams;
fn exactTerrainProducerViewValid()->bool {
 return exactTerrainParams.extent.z!=0u&&all(exactTerrainParams.extent.xy>vec2u(0u))
  &&all(textureDimensions(exactTerrainTarget)==exactTerrainParams.extent.xy)
  &&all(exactTerrainParams.viewport==vec4u(u32(u.resolutionEyeTime.z),0u,vec2u(uResolution())))
  &&all(exactTerrainParams.viewport.zw>vec2u(0u))
  &&all(exactTerrainParams.viewport.xy<=exactTerrainParams.extent.xy)
  &&all(exactTerrainParams.viewport.zw<=exactTerrainParams.extent.xy)
  &&all(exactTerrainParams.viewport.xy+exactTerrainParams.viewport.zw<=exactTerrainParams.extent.xy)
  &&uAperture()==0.0;
}
fn exactTerrainStoreCompleted(pixel:vec2i,state:ReliefRootState)->bool {
 let status=state.control.x;let t=state.cursor.z;let bits=bitcast<u32>(t);
 if(status==1u){
  if((bits&0x7f800000u)==0x7f800000u||t<0.01||t>1.0e12){return false;}
 }else if(status!=2u||bits!=0xbf800000u){return false;}
 textureStore(exactTerrainTarget,pixel,vec4u(bits,status,0u,0u));return true;
}
`;
  const seed=`
@compute @workgroup_size(8,8) fn exactTerrainSeedMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=exactTerrainParams.viewport.zw)){return;}
 if(!exactTerrainProducerViewValid()){
  if(all(gid.xy==vec2u(0u))){atomicAdd(&exactTerrainLedger.invalid,1u);}return;
 }
 if(all(gid.xy==vec2u(0u))){
  atomicStore(&exactTerrainLedger.epoch,exactTerrainParams.extent.z);
  atomicStore(&exactTerrainLedger.view,exactTerrainParams.extent.w);
 }
 let pixel=gid.xy+exactTerrainParams.viewport.xy;
 textureStore(exactTerrainTarget,vec2i(pixel),vec4u(0u));
 let ro=uCamPos();let rd=proCameraRay(proScreenUv(vec2i(pixel),exactTerrainParams.extent.xy),vec2f(0.0),0.0);
 let state=seedReliefRoot(ro,rd,0.01,1.0e12,exactTerrainParams.extent.z,exactTerrainParams.extent.w);
 atomicAdd(&exactTerrainLedger.initialized,1u);
 if(state.control.x==0u){
  atomicAdd(&exactTerrainLedger.pending,1u);let index=atomicAdd(&exactTerrainLedger.count,1u);
  if(index>=arrayLength(&exactTerrainQueue)){atomicAdd(&exactTerrainLedger.overflow,1u);return;}
  exactTerrainQueue[index]=ExactTerrainRecord(vec4u(pixel,exactTerrainParams.extent.zw),state);return;
 }
 if(exactTerrainStoreCompleted(vec2i(pixel),state)){atomicAdd(&exactTerrainLedger.completed,1u);}
 else{atomicAdd(&exactTerrainLedger.invalid,1u);}
}
`;
  const advance=`
@compute @workgroup_size(64) fn exactTerrainAdvanceMain(@builtin(global_invocation_id) gid:vec3u){
 let index=gid.x;
 if(index>=min(atomicLoad(&exactTerrainLedger.count),arrayLength(&exactTerrainQueue))){return;}
 if(!exactTerrainProducerViewValid()||atomicLoad(&exactTerrainLedger.epoch)!=exactTerrainParams.extent.z
  ||atomicLoad(&exactTerrainLedger.view)!=exactTerrainParams.extent.w){atomicAdd(&exactTerrainLedger.invalid,1u);return;}
 let record=exactTerrainQueue[index];
 if(any(record.pixel.zw!=exactTerrainParams.extent.zw)
  ||any(record.pixel.xy<exactTerrainParams.viewport.xy)
  ||any(record.pixel.xy>=exactTerrainParams.viewport.xy+exactTerrainParams.viewport.zw)){
  atomicAdd(&exactTerrainLedger.invalid,1u);return;
 }
 if(record.root.control.x!=0u){return;}
 let ro=uCamPos();let rd=proCameraRay(proScreenUv(vec2i(record.pixel.xy),exactTerrainParams.extent.xy),vec2f(0.0),0.0);
 if(any(bitcast<vec3u>(ro)!=bitcast<vec3u>(record.root.rayOrigin.xyz))
  ||any(bitcast<vec3u>(rd)!=bitcast<vec3u>(record.root.rayDirection.xyz))){atomicAdd(&exactTerrainLedger.invalid,1u);return;}
 let next=advanceReliefRoot(record.root,1024u,exactTerrainParams.extent.z,exactTerrainParams.extent.w);
 exactTerrainQueue[index]=ExactTerrainRecord(record.pixel,next);
 if(next.control.x==0u){return;}
 if(exactTerrainStoreCompleted(vec2i(record.pixel.xy),next)){
  atomicSub(&exactTerrainLedger.pending,1u);atomicAdd(&exactTerrainLedger.completed,1u);
 }else{atomicAdd(&exactTerrainLedger.invalid,1u);}
}
`;
  const layouts=[{binding:0,visibility:4,storageTexture:{access:'write-only',format:'rgba32uint',viewDimension:'2d'}},
    {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:112}},
    {binding:2,visibility:4,buffer:{type:'storage',minBindingSize:32}},
    {binding:3,visibility:4,buffer:{type:'uniform',minBindingSize:32}}];
  return Object.freeze({abi:EXACT_TERRAIN_PRODUCER_ABI,
    seed:assembleBodyQueryModule(continued,selector,groups,shared+seed,'exactTerrainSeedMain',layouts),
    advance:assembleBodyQueryModule(continued,selector,groups,shared+advance,'exactTerrainAdvanceMain',layouts)});
}

export function validateExactTerrainLedger(words,{count,epoch,view}){
  if(Object.prototype.toString.call(words)!=='[object Uint32Array]'||words.length!==8
    ||Object.prototype.toString.call(words.buffer)!=='[object ArrayBuffer]'
    ||!Number.isInteger(count)||count<=0||count>4096*4096
    ||!Number.isInteger(epoch)||epoch<=0||epoch>0xffffffff
    ||!Number.isInteger(view)||view<0||view>0xffffffff)throw TypeError('Exact bounded readiness ledger required');
  const [initialized,completed,pending,invalid,overflow,queued,actualEpoch,actualView]=words;
  return Object.freeze({ready:initialized===count&&completed===count&&pending===0&&invalid===0&&overflow===0
    &&queued<=count&&actualEpoch===epoch&&actualView===view,
    initialized,completed,pending,invalid,overflow,queued,epoch:actualEpoch,view:actualView});
}
