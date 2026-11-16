import {createReliefRootContinuationWGSL} from '../shaders/webgpu/relief-root-continuation.mjs';

const DIRECTION=`fn globalReliefDirection(pos: vec3f) -> vec3f {
  let up = normalize(uCamPos() - uBodyCenter());
  let d = pos - uCamPos();
  return normalize(up * (uGravityBodyRadius() + uCameraHeight()) + d);
}`;

/** Isolated QA consumer. Proposals and tags never independently authorize skips.
 * Physical field/camera ownership is a private-upload harness responsibility.
 */
export function createPrimaryNormalPrefixConsumerSources(original,selector,{bases,sourceTag=7,viewTag=11,count=19}={}){
  if(typeof original!=='string'||typeof selector?.functionRange!=='function'||typeof selector?.selectStageModuleSource!=='function'
    ||count!==19||![sourceTag,viewTag].every(n=>Number.isSafeInteger(n)&&n>0&&n<=0xffffffff)
    ||!Array.isArray(bases)||bases.length!==4||!Array.from(bases).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=0xffffffff))
    throw TypeError('Original source, selector and exact bounded consumer metadata required');
  if(/\b(?:prefixRawVirtual|PrefixCase96|prefixPixels|prefixResults)\b/.test(original))throw Error('Prefix consumer name collision');
  if(selector.functionRange(original,'globalReliefDirection').text!==DIRECTION)throw Error('Canonical direction clone drift');
  const root=selector.functionRange(original,'intersectGlobalReliefDistance').text;
  for(const anchor of ['var tEnter = max(minT, shell.x);','let tExit = min(maxT, shell.y);',
    'if (abs(f) <= max(0.05, abs(t) * 1.0e-6))'])if(root.split(anchor).length!==2)throw Error('Canonical root admission drift');
  const constants=`const PREFIX_SOURCE:u32=${sourceTag}u;const PREFIX_VIEW:u32=${viewTag}u;const PREFIX_COUNT:u32=19u;`;
  const cases=`struct PrefixCase96 { ro:vec4f,rd:vec4f,time:vec4f,bases:vec4u,samples0:vec4f,samples1:vec4f, }
@group(1) @binding(1) var<storage,read_write> prefixCases:array<PrefixCase96>;
@group(2) @binding(0) var<storage,read> prefixPixels:array<vec4u>;
@group(2) @binding(1) var<storage,read_write> prefixTickets:array<vec4u>;
@group(2) @binding(3) var<uniform> prefixControl:vec4u;
${constants}
fn prefixFinite(v:f32)->bool{return (bitcast<u32>(v)&0x7fffffffu)<0x7f800000u;}
fn prefixRay(i:u32)->vec3f{return proCameraRay(proScreenUv(vec2i(prefixPixels[i].xy),vec2u(uResolution())),vec2f(0.0),0.0);}
fn prefixShell(ro:vec3f,rd:vec3f)->vec2f{
  let shell=intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius()+globalRelief[5]);
  return vec2f(max(max(0.01,shell.x),0.0),min(1e12,shell.y));
}
`;
  const raw=DIRECTION.replace('globalReliefDirection','prefixRawVirtual')
    .replace('return normalize(up * (uGravityBodyRadius() + uCameraHeight()) + d);','return up * (uGravityBodyRadius() + uCameraHeight()) + d;');
  const gather=selector.selectStageModuleSource(original+'\n'+cases+raw+`
@compute @workgroup_size(64) fn prefixGatherMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=PREFIX_COUNT){return;}let ro=uCamPos();let rd=prefixRay(i);let shell=prefixShell(ro,rd);
  let start=shell.x;let v=prefixRawVirtual(ro+rd*start);var span=1e30;
  var valid=all(abs(v.xy)>=vec2f(1.1754943508222875e-38))&&v.z>=1.1754943508222875e-38;
  for(var axis=0u;axis<3u;axis++){
    var crossing=1e30;
    if(v[axis]>0.0&&rd[axis]<0.0){crossing=v[axis]/-rd[axis];}
    else if(v[axis]<0.0&&rd[axis]>0.0){crossing=-v[axis]/rd[axis];}
    if(prefixFinite(crossing)&&crossing>0.0){span=min(span,crossing);}
  }
  let end=min(shell.y,start+span*0.5);
  valid=valid&&span<1e30&&prefixFinite(start)&&prefixFinite(end)&&end>start&&end<=1e7;
  let stop=select(start,end,valid);
  prefixCases[i]=PrefixCase96(vec4f(ro,0.0),vec4f(rd,0.0),vec4f(start,stop,0.0,0.0),
    vec4u(${bases.map(n=>n+'u').join(',')}),vec4f(0.0),vec4f(0.0));
  prefixTickets[i]=vec4u(PREFIX_SOURCE+select(0u,1u,prefixControl.w==2u),PREFIX_VIEW+select(0u,1u,prefixControl.w==3u),i,PREFIX_COUNT);
}`,'prefixGatherMain');
  const work=`struct PrefixBound96 { field:vec2f,parent:vec2f,altitude:vec2f,mask:vec2f,actor:vec2f,actorWeight:vec2f,camera:vec2f,cameraWeight:vec2f,policy:vec4u,state:vec4u, }
@group(1) @binding(2) var<storage,read_write> prefixWork:array<PrefixBound96>;
struct PrefixResult112 { state:ReliefRootState,admission:vec4u, }
@group(2) @binding(2) var<storage,read_write> prefixResults:array<PrefixResult112>;
`;
  const continued=createReliefRootContinuationWGSL(original,selector.functionRange);
  const rootSource=selector.selectStageModuleSource(continued+'\n'+cases+work+`
@compute @workgroup_size(64) fn prefixRootMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=PREFIX_COUNT){return;}let ro=uCamPos();let rd=prefixRay(i);let shell=prefixShell(ro,rd);
  var minT=0.01;var admitted=false;
  if(prefixControl.w!=0u){
    let c=prefixCases[i];let b=prefixWork[i];let ticket=prefixTickets[i];
    let exactRay=all(bitcast<vec3u>(c.ro.xyz)==bitcast<vec3u>(ro))&&all(bitcast<vec3u>(c.rd.xyz)==bitcast<vec3u>(rd))&&bitcast<u32>(c.time.x)==bitcast<u32>(shell.x);
    let exactTicket=all(ticket==vec4u(PREFIX_SOURCE,PREFIX_VIEW,i,PREFIX_COUNT));
    let complete=all(b.policy==vec4u(2u,0u,0u,0u))&&all(b.state==vec4u(4u,31u,3u,0u));
    let validEnd=prefixFinite(c.time.y)&&c.time.y>shell.x&&c.time.y<=shell.y;
    let tolerance=max(0.05,max(abs(c.time.x),abs(c.time.y))*1.0e-6);
    let positive=prefixFinite(b.field.x)&&prefixFinite(b.field.y)&&b.field.x<=b.field.y&&b.field.x>tolerance;
    admitted=exactRay&&exactTicket&&complete&&validEnd&&positive;
    if(admitted){minT=c.time.y;}
  }
  prefixResults[i].state=seedReliefRoot(ro,rd,minT,1e12,PREFIX_SOURCE,PREFIX_VIEW);
  prefixResults[i].admission=vec4u(select(0u,1u,admitted),bitcast<u32>(minT),bitcast<u32>(shell.x),bitcast<u32>(shell.y));
}`,'prefixRootMain');
  // The untimed original reference does not use continuation or bound admission.
  const reference=selector.selectStageModuleSource(continued+'\n'+cases+work+`
@compute @workgroup_size(64) fn prefixOriginalMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=PREFIX_COUNT){return;}let ro=uCamPos();let rd=prefixRay(i);
  var state=ReliefRootState();state.cursor.z=intersectGlobalReliefDistance(ro,rd,0.01,1e12);
  prefixResults[i]=PrefixResult112(state,vec4u(0u));
}`,'prefixOriginalMain');
  return Object.freeze({gather,root:rootSource,reference});
}
