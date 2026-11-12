import {createHash} from 'node:crypto';
import {buildAtmosphereFixedSlotStages} from './atmosphere-fixed-slot-stages.mjs';
import {buildAtmosphereRequestGather} from './atmosphere-request-gather.mjs';

export const horizonPredicate='abs(dot(normalize(u.sunDirIntensity.xyz), normalize(uCamPos() - uBodyCenter()))) < 0.1';
const pin='2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5';
function once(source,from,to){if(source.split(from).length!==2)throw Error('Horizon repair source drift');return source.replace(from,to);}
function edit(source,name,selector,change){const range=selector.functionRange(source,name);return source.slice(0,range.start)+change(range.text)+source.slice(range.end);}

// Mono QA only. Epoch owns immutable scene, input textures and shader graph.
export function buildAtmosphereHorizonRepairStages(source,{selector}={}){
  if(createHash('sha256').update(source).digest('hex')!==pin)throw Error('Horizon repair source pin mismatch');
  if(/\bqaHorizon/.test(selector.maskStageComments(source)))throw Error('Horizon repair namespace collision');
  const fixed=buildAtmosphereFixedSlotStages(source,{selector});
  const tiled=buildAtmosphereRequestGather(source,{selector,tiled:true,fixedSlots:true}).source;
  const helpers=`
fn qaHorizonBase(pixel: vec2u) -> u32 {
  let tile=qaRequestGatherControl.tile;
  let capacity=arrayLength(&qaRequestGatherControl.records)/12u;
  if (qaRequestGatherControl.epoch == 0u || tile.z == 0u || tile.z > capacity) { return 0xffffffffu; }
  if (tile.w == 0u || tile.w > capacity/tile.z) { return 0xffffffffu; }
  if (any(pixel < tile.xy) || any(pixel-tile.xy >= tile.zw)) { return 0xffffffffu; }
  return ((pixel.y-tile.y)*tile.z+pixel.x-tile.x)*12u;
}
fn qaHorizonMiss(ro: vec3f, rd: vec3f) -> f32 {
  atomicAdd(&qaRequestGatherControl.fallback,1u);
  let base=qaHorizonBase(qaRequestGatherPixel);
  if (base != 0xffffffffu) { qaRequestGatherControl.records[base].origin.w=1.0; }
  return 0.0;
}
`;
  const mainAdmission=`
  if (gid.z != 0u || uEyeOffsetX() != 0.0 || any(uResolution() != vec2f(dims))) { return; }
`;
  const mainEdit=(code,mode)=>edit(code,'atmosphereMain',selector,text=>{
    const anchor='  let baseUv = proScreenUv(pixel, dims);';
    let inserted=mainAdmission;
    if(mode!=='repair')inserted+=`  if (!(${horizonPredicate})) { return; }\n`;
    inserted+='  let qaHorizonSlot=qaHorizonBase(vec2u(pixel));\n';
    if(mode==='gather')inserted+=`  if (qaHorizonSlot == 0xffffffffu) { return; }
  // Initialize before this pixel publishes any rays, including zero-request pixels.
  qaRequestGatherControl.records[qaHorizonSlot]=QaRequestGatherRecord(vec4f(0.0),vec4f(0.0),
    vec4u(vec2u(pixel),0u,0u),vec4u(0u,qaRequestGatherControl.epoch,0u,0u));
`;
    if(mode==='fast')inserted+='  if (qaHorizonSlot == 0xffffffffu) { return; }\n';
    if(mode==='repair')inserted+=`  if (qaHorizonSlot != 0xffffffffu) {
    let marker=qaRequestGatherControl.records[qaHorizonSlot];
    if (marker.reserved.y == qaRequestGatherControl.epoch && all(marker.identity.xy == vec2u(pixel))
        && marker.origin.w == 0.0) { return; }
  }
`;
    return once(text,anchor,inserted+anchor);
  });
  let gather=mainEdit(fixed.gather+'\n'+helpers,'gather');
  let fast=mainEdit(fixed.resolve+'\n'+helpers,'fast');
  // Only atmosphereMain -> applyProEffectsAtmos(..., true) is admitted here.
  const apply=selector.functionRange(source,'applyProEffectsAtmos').text;
  const begin=apply.indexOf('    if (primarySegmentResolved) {');
  const end=apply.indexOf('    color = color * atmosphereLayer.transmission');
  if(begin<0||end<=begin||!apply.slice(begin,end).includes(`if (${horizonPredicate})`))throw Error('Horizon predicate drift');
  const boundedLine=apply.slice(begin,end).split('\n').filter(line=>line.includes('atmosphereLayer = integrateAtmosphereSegmentBounded('));
  if(boundedLine.length!==1)throw Error('Horizon bounded expression drift');
  fast=edit(fast,'applyProEffectsAtmos',selector,text=>once(text,apply.slice(begin,end),boundedLine[0]+'\n'));
  const trace=`  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
`;
  for(const name of ['integrateAtmosphereSegmentBounded','integrateAtmosphereSegmentUnoccluded'])
    fast=edit(fast,name,selector,text=>once(text,trace,''));
  fast=edit(fast,'qaAtmosphereQueryFallback',selector,text=>once(text,'  return intersectGravityBody(ro,rd);','  return qaHorizonMiss(ro,rd);'));
  // qaAtmosphereQueryFallback already accounts the failure; avoid double counting.
  fast=edit(fast,'qaHorizonMiss',selector,text=>once(text,'  atomicAdd(&qaRequestGatherControl.fallback,1u);\n',''));
  let repair=edit(tiled,'atmosphereMain',selector,()=>{
    let main=selector.functionRange(source,'atmosphereMain').text;
    return once(main,'  let pixel = proPixelCoord(gid);',
      '  if (gid.x >= qaRequestGatherControl.tile.z || gid.y >= qaRequestGatherControl.tile.w) { return; }\n  let pixel = proPixelCoord(gid + vec3u(qaRequestGatherControl.tile.xy,0u));');
  });
  repair=edit(repair,'integrateAtmosphereSegmentBounded',selector,
    ()=>selector.functionRange(source,'integrateAtmosphereSegmentBounded').text);
  repair=mainEdit(repair+'\n'+helpers,'repair');
  const select=code=>selector.selectStageModuleSource(code,'atmosphereMain');
  gather=select(gather);fast=select(fast);repair=select(repair);
  const masked=selector.maskStageComments(fast);
  if(/\b(?:intersectGravityBody|intersectGravityBodyDistanceHit|intersectGlobalReliefDistance)\s*\(/.test(masked))
    throw Error('Fast horizon resolve retains canonical solver dependency');
  return {gather,query:fixed.query,fastResolve:fast,repair,controlBytes:32,recordBytes:64,
    horizonPredicate,scope:'OFF mono horizon QA; gather/query/fastResolve/repair mandatory ordered passes; original fxTemp immutable; host canonical outside horizon; no GPU qualification'};
}
