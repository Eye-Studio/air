import {createReliefRootContinuationWGSL} from './relief-root-continuation.mjs';
import {assembleBodyQueryModule} from './body-query-stage.mjs';

export const RELIEF_PRIMARY_TAIL_ABI=Object.freeze({headerBytes:16,recordBytes:112,paramsBytes:16,workgroupSize:64});

/** Inactive dry-world primary candidate. Caller must retain immutable scene/view
 * resources and reject a frame with overflow, invalid or unfinished records.
 */
export function createReliefPrimaryTailModules(source,selector,groups,options={}){
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>k!=='cameraContinuation')
    ||options.cameraContinuation!==undefined&&typeof options.cameraContinuation!=='boolean')throw TypeError('Strict cameraContinuation option required');
  if(typeof source!=='string'||!selector?.functionRange||!Array.isArray(groups)||groups.length!==3
    ||/\breliefTail\w*\b/.test(source))throw TypeError('Fresh primary source, selector and three layouts required');
  const root=selector.functionRange(source,'intersectGlobalReliefDistance');
  if(!root||root.text.match(/^  let stepLimit = [^;\n]+;$/m)?.[0]!=='  let stepLimit = 1024;')
    throw Error('Specialized v3 primary root required');
  let shared=createReliefRootContinuationWGSL(source,selector.functionRange);
  // The original API stays available to the source generator; only the private
  // primary module redirects its scene query to the retained root state.
  const range=selector.functionRange(shared,'intersectGlobalReliefDistance');
  shared=shared.slice(0,range.start)+`fn intersectGlobalReliefDistance(ro:vec3f,rd:vec3f,minT:f32,maxT:f32)->f32 {
  if(reliefTailMode==2u){return reliefTailRoot.cursor.z;}
  reliefTailRoot=seedReliefRoot(ro,rd,minT,maxT,reliefTailParams.x,reliefTailParams.y);
  reliefTailMode=1u;return reliefTailRoot.cursor.z;
}`+shared.slice(range.end);
  if(options.cameraContinuation===true){
    const advance=selector.functionRange(shared,'advanceReliefRoot');
    const signature='expectedView:u32)->ReliefRootState';
    const origin='  let ro=state.rayOrigin.xyz;let rd=state.rayDirection.xyz;';
    if(advance.text.split(signature).length!==2||advance.text.split(origin).length!==2)throw Error('Canonical advance camera anchors changed');
    const code=advance.text.replace(signature,'expectedView:u32,pixel:vec2i)->ReliefRootState').replace(origin,`
  let ro=uCamPos();
  let rd=proCameraRay(proScreenUv(pixel,vec2u(uResolution())),vec2f(0.0),0.0);
  if(any(ro!=state.rayOrigin.xyz)||any(rd!=state.rayDirection.xyz)){
    var mismatch=state;mismatch.control.x=3u;return mismatch;
  }`);
    shared=shared.slice(0,advance.start)+code+shared.slice(advance.end);
  }
  const declarations=`
struct ReliefTailRecord { pixel:vec4u, root:ReliefRootState, }
struct ReliefTailQueue {
  count:atomic<u32>, overflow:atomic<u32>, pending:atomic<u32>, invalid:atomic<u32>,
  records:array<ReliefTailRecord>,
}
@group(3) @binding(0) var<storage,read_write> reliefTailQueue:ReliefTailQueue;
@group(3) @binding(1) var<storage,read_write> reliefTailDispatch:array<u32>;
@group(3) @binding(2) var<uniform> reliefTailParams:vec4u;
var<private> reliefTailMode:u32=0u;
var<private> reliefTailRoot:ReliefRootState;
`;
  const seed=selector.functionRange(shared,'traceMain');
  const anchor='  storePrimaryHit(pixel, hit);';
  if(!seed||seed.text.split(anchor).length!==2)throw Error('Canonical primary store required');
  const seedEntry='@compute @workgroup_size(8,8)\n'+seed.text.replace('fn traceMain(','fn reliefTailSeedMain(').replace(anchor,anchor+`
  if(reliefTailMode==1u&&reliefTailRoot.control.x==0u){
    let slot=atomicAdd(&reliefTailQueue.count,1u);
    if(slot>=arrayLength(&reliefTailQueue.records)){atomicAdd(&reliefTailQueue.overflow,1u);return;}
    reliefTailQueue.records[slot]=ReliefTailRecord(vec4u(vec2u(pixel),reliefTailParams.xy),reliefTailRoot);
    atomicAdd(&reliefTailQueue.pending,1u);
  }`);
  const prepareEntry=`
@compute @workgroup_size(1) fn reliefTailPrepareMain(){
  if(arrayLength(&reliefTailDispatch)<3u){return;}
  let count=min(atomicLoad(&reliefTailQueue.count),arrayLength(&reliefTailQueue.records));
  reliefTailDispatch[0]=(count+63u)/64u;reliefTailDispatch[1]=1u;reliefTailDispatch[2]=1u;
}`;
  const advanceEntry=`
@compute @workgroup_size(64) fn reliefTailAdvanceMain(@builtin(global_invocation_id) gid:vec3u){
  let count=min(atomicLoad(&reliefTailQueue.count),arrayLength(&reliefTailQueue.records));
  if(gid.x>=count){return;}
  let record=reliefTailQueue.records[gid.x];if(record.root.control.x!=0u){return;}
  let next=advanceReliefRoot(record.root,1024u,reliefTailParams.x,reliefTailParams.y${options.cameraContinuation===true?',vec2i(record.pixel.xy)':''});
  reliefTailQueue.records[gid.x].root=next;
  // Unsigned modular decrement; each previously-pending record completes once.
  if(next.control.x!=0u){atomicAdd(&reliefTailQueue.pending,0xffffffffu);}
  if(next.control.x==3u){atomicAdd(&reliefTailQueue.invalid,1u);}
}`;
  const finishEntry=`
@compute @workgroup_size(64) fn reliefTailFinishMain(@builtin(global_invocation_id) gid:vec3u){
  if(atomicLoad(&reliefTailQueue.overflow)!=0u||atomicLoad(&reliefTailQueue.pending)!=0u||atomicLoad(&reliefTailQueue.invalid)!=0u){return;}
  let count=min(atomicLoad(&reliefTailQueue.count),arrayLength(&reliefTailQueue.records));
  if(gid.x>=count){return;}
  let record=reliefTailQueue.records[gid.x];
  if(any(record.pixel.zw!=reliefTailParams.xy)||any(record.pixel.xy>=reliefTailParams.zw)||
     record.root.control.z!=reliefTailParams.x||record.root.control.w!=reliefTailParams.y||
     !(record.root.control.x==1u||record.root.control.x==2u)){
    atomicAdd(&reliefTailQueue.invalid,1u);return;
  }
  reliefTailMode=2u;reliefTailRoot=record.root;
  let hit=traceScene(record.root.rayOrigin.xyz,record.root.rayDirection.xyz);
  storePrimaryHit(vec2i(record.pixel.xy),hit);
}`;
  const layouts=[
    {binding:0,visibility:4,buffer:{type:'storage',minBindingSize:128}},
    {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:12}},
    {binding:2,visibility:4,buffer:{type:'uniform',minBindingSize:16}},
  ];
  const entries={seed:seedEntry,prepare:prepareEntry,advance:advanceEntry,finish:finishEntry};
  return Object.fromEntries(Object.entries(entries).map(([kind,entry])=>{
    const name='reliefTail'+kind[0].toUpperCase()+kind.slice(1)+'Main';
    // Layout admission remains dependency-pruned for each small stage.
    const bindings=kind==='prepare'?[0,1]:[0,2];
    return[kind,assembleBodyQueryModule(shared,selector,groups,declarations+entry,name,layouts.filter(l=>bindings.includes(l.binding)))];
  }));
}
