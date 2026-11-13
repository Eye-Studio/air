import {createAtmosphereSolarEstimatorWGSL} from './atmosphere-solar-estimator.mjs';
import {createAtmosphereSolarCycleWGSL} from './atmosphere-solar-cycle.mjs';

/** OFF finite-primary source variant. Requires a complete frozen-input identity
 * and matching pingpong owner. Sky, unresolved paths and optics stay canonical.
 */
export function withAtmosphereSolarHistory(source,selector,{group=2}={}) {
  if(!Number.isInteger(group)||group<0||group>3)throw RangeError('Solar history bind group');
  if(typeof source!=='string'||new RegExp('@group\\s*\\(\\s*'+group+'\\s*\\)').test(source))
    throw Error('Solar history requires unused resource group');
  const once=(text,a,b)=>{
    if(text.split(a).length!==2)throw Error('Solar history source contract drift: '+a);
    return text.replace(a,b);
  };
  // This authenticates the full RGB/sunless core before deriving either helper.
  const estimated=createAtmosphereSolarEstimatorWGSL(source,selector);
  const core=selector.functionRange(source,'integrateAtmosphereSegment').text;
  const solarStart=core.indexOf('    var odSun = -1.0;');
  const solarEnd=core.indexOf('    transView = transView * segmentTransmittance;');
  if(solarStart<0||solarEnd<=solarStart)throw Error('Solar extinction anchor drift');
  let extinction=core.slice(0,solarStart)+core.slice(solarEnd);
  extinction=once(extinction,'fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool)',
    'fn integrateAtmosphereSolarExtinction(rd: vec3f, maxDist: f32)');
  const bodyStart=extinction.indexOf('  if (traceBody) {');
  const bodyEnd=extinction.indexOf('  let path =',bodyStart);
  if(bodyStart<0||bodyEnd<=bodyStart)throw Error('Solar finite path anchor drift');
  extinction=extinction.slice(0,bodyStart)+extinction.slice(bodyEnd);
  extinction=once(extinction,'  let localUp = normalize(uCamPos() - uBodyCenter());\n','');
  const apply=selector.functionRange(source,'applyProEffectsAtmos');
  let changed=once(apply.text,'fn applyProEffectsAtmos(','fn applySolarHistoryEffectsAtmos(');
  changed=once(changed,'primarySegmentResolved: bool) -> vec3f',
    'primarySegmentResolved: bool, solarPixelIndex: u32) -> vec3f');
  changed=once(changed,'atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);',
    'atmosphereLayer = integrateAtmosphereSolarHistory(rd, hit1.t, solarPixelIndex);');
  const entry=selector.functionRange(source,'atmosphereMain');
  let entryText=once(entry.text,'  var color = staged.rgb;',
    '  let solarPixelIndex = u32(pixel.y) * dims.x + u32(pixel.x);\n'
    +'  let solarHistoryCompatible = solarHistoryFrame.w == dims.x && arrayLength(&solarHistoryPrevious) == dims.x * dims.y && arrayLength(&solarHistoryNext) == dims.x * dims.y;\n'
    +'  if (solarHistoryCompatible) { solarHistoryNext[solarPixelIndex] = SolarCycleState(vec3f(0.0),0u); }\n'
    +'  var color = staged.rgb;');
  entryText=once(entryText,'color = applyProEffectsAtmos(rd, hit, color, hit.t, true);',
    'if (solarHistoryCompatible) { color = applySolarHistoryEffectsAtmos(rd, hit, color, hit.t, true, solarPixelIndex); }\n'
    +'    else { color = applyProEffectsAtmos(rd, hit, color, hit.t, true); }');
  const rewritten=estimated.slice(0,entry.start)+entryText+estimated.slice(entry.end);
  return rewritten+'\n'+createAtmosphereSolarCycleWGSL()+'\n'+extinction+'\n'+changed+`
@group(${group}) @binding(0) var<uniform> solarHistoryFrame:vec4u;
@group(${group}) @binding(1) var<storage,read> solarHistoryPrevious:array<SolarCycleState>;
@group(${group}) @binding(2) var<storage,read_write> solarHistoryNext:array<SolarCycleState>;
fn integrateAtmosphereSolarHistory(rd:vec3f,maxDist:f32,index:u32)->AtmosphereTransport {
 if(index>=arrayLength(&solarHistoryPrevious)||index>=arrayLength(&solarHistoryNext)) {
   return integrateAtmosphereSegment(rd,maxDist,false);
 }
 let previous=solarHistoryPrevious[index];
 if(solarHistoryFrame.z!=0u&&solarHistoryFrame.y==0u) {
   let invalid=AtmosphereSolarEstimate(AtmosphereTransport(vec3f(0.0),vec3f(1.0)),false);
   let checked=accumulateAtmosphereSolarStratum(previous,invalid,12u,false);
   if(checked.complete) {
     solarHistoryNext[index]=checked.state;
     return AtmosphereTransport(checked.mean,integrateAtmosphereSolarExtinction(rd,maxDist).transmission);
   }
   // A stale/corrupt completed history must never become an unlit surface.
   solarHistoryNext[index]=SolarCycleState(vec3f(0.0),0u);
   return integrateAtmosphereSegment(rd,maxDist,false);
 }
 let estimate=integrateAtmosphereSolarStratum(rd,maxDist,solarHistoryFrame.x);
 let result=accumulateAtmosphereSolarStratum(previous,estimate,solarHistoryFrame.x,solarHistoryFrame.y!=0u);
 solarHistoryNext[index]=result.state;
 if(!result.accepted){return integrateAtmosphereSegment(rd,maxDist,false);}
 return AtmosphereTransport(result.mean,estimate.value.transmission);
}
`;
}
