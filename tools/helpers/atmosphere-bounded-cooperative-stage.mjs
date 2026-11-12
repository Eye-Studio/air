import {createHash} from 'node:crypto';

const pin='2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5';
const predicate='abs(dot(normalize(u.sunDirIntensity.xyz), normalize(uCamPos() - uBodyCenter()))) < 0.1';
function once(s,a,b){if(s.split(a).length!==2)throw Error('Bounded cooperative anchor drift');return s.replace(a,b);}
function between(s,a,b){const start=s.indexOf(a),end=s.indexOf(b,start+a.length);if(start<0||end<0||s.indexOf(a,start+1)>=0)throw Error('Bounded cooperative range drift');return s.slice(start,end);}

/** OFF mono horizon shader. Host dispatch: ceil(width/4),height,1. No new bindings. */
export function buildAtmosphereBoundedCooperativeStage(source,{selector,counts=false}={}){
  if(typeof counts!=='boolean')throw TypeError('Boolean cooperative counts option required');
  if(createHash('sha256').update(source).digest('hex')!==pin)throw Error('Bounded cooperative source pin mismatch');
  if(/\bqaBc\w*/.test(selector.maskStageComments(source)))throw Error('Bounded cooperative namespace collision');
  const core=selector.functionRange(source,'integrateAtmosphereSegmentBounded').text;
  const effects=selector.functionRange(source,'applyProEffectsAtmos').text;
  const loop='  for (var i = 0; i < 12; i = i + 1) {';
  let prefix=core.slice(core.indexOf('{')+1,core.indexOf(loop));
  prefix=once(prefix,`  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
`,'');
  prefix=prefix.replaceAll('return AtmosphereTransport(vec3f(0.0), vec3f(1.0));','return result;');
  const sample=between(core,'    let fi =','      let potential =');
  const budget=between(core,'      var visible = false;','      if (!visible) {');
  const potential=core.split('\n').filter(s=>s.includes('let potential ='));
  const boundedCall=effects.split('\n').filter(s=>s.includes('atmosphereLayer = integrateAtmosphereSegmentBounded('));
  if(potential.length!==1||boundedCall.length!==1)throw Error('Bounded cooperative expression drift');
  const errorBudget=boundedCall[0].slice(boundedCall[0].indexOf('false, ')+7,-2);
  let compose=once(effects,'fn applyProEffectsAtmos(','fn qaBcCompose(');
  compose=once(compose,'primarySegmentResolved: bool)','primarySegmentResolved: bool, atmosphereLayer: AtmosphereTransport)');
  const block=between(effects,'    var atmosphereLayer: AtmosphereTransport;','    color = color * atmosphereLayer.transmission');
  compose=once(compose,block,'');
  const helpers=`
${counts?'@group(2) @binding(0) var<storage, read_write> qaBcQueryCounts: array<u32>;':''}
struct QaBcParameters {
  pathStart:f32, path:f32, stepLen:f32, phaseR:f32, phaseM:f32,
  betaR:vec3f, betaM:vec3f, extinction:vec3f, remainingBudget:vec3u,
}
struct QaBcOptics { transmission:vec3f, sun:vec3f, scatter:vec3f, position:vec3f, eligible:u32, }
var<workgroup> qaBcParameters:array<QaBcParameters,4>;
var<workgroup> qaBcOptics:array<QaBcOptics,48>;
var<workgroup> qaBcPotential:array<vec3f,48>;
var<workgroup> qaBcVisible:array<u32,48>;
var<workgroup> qaBcRequested:array<u32,48>;
var<workgroup> qaBcTransmission:array<vec3f,4>;
fn qaBcPrepare(rd:vec3f,maxDist:f32,errorBudget:vec3f)->QaBcParameters {
  var result:QaBcParameters;
${prefix}
  result.pathStart=pathStart;result.path=path;result.stepLen=stepLen;
  result.phaseR=phaseR;result.phaseM=phaseM;result.betaR=betaR;result.betaM=betaM;
  result.extinction=extinction;result.remainingBudget=remainingBudget;return result;
}
${compose}
@compute @workgroup_size(16,4,1)
fn qaBoundedCooperativeMain(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_id) local:vec3u){
  let dims=textureDimensions(gbufHit0);
  let x=group.x*4u+local.y;let y=group.y;
  let valid=group.z==0u && x<dims.x && y<dims.y && uEyeOffsetX()==0.0 && all(uResolution()==vec2f(dims));
  let pixel=vec2i(vec2u(x,y));let slot=local.y*12u+min(local.x,11u);
  var rd=vec3f(0.0);var hit:Hit;var baseColor=vec3f(0.0);
  var admitted=false;
  if(valid){
    hit=loadPrimaryHit(pixel);let baseUv=proScreenUv(pixel,dims);
    rd=proCameraRay(baseUv,vec2f(0.0),0.0);baseColor=textureLoad(fxTemp,pixel).rgb;
    admitted=(${predicate});
  }
  if(local.x<12u){
    var empty:QaBcOptics;empty.transmission=vec3f(1.0);qaBcOptics[slot]=empty;
    qaBcPotential[slot]=vec3f(0.0);qaBcVisible[slot]=0u;qaBcRequested[slot]=0u;
  }
  if(local.x==12u){
    var params:QaBcParameters;qaBcTransmission[local.y]=vec3f(1.0);
    if(valid && admitted && !waterContains(uCamPos()) && hit.t>0.0 && hit.isRing<0.5 && u.atmosphereParams.z>0.5){
      let errorBudget=${errorBudget};
      params=qaBcPrepare(rd,hit.t,errorBudget);
    }
    qaBcParameters[local.y]=params;
  }
  workgroupBarrier();
  let params=qaBcParameters[local.y];
  if(local.x<12u && params.path>0.0){
    let i=i32(local.x);let pathStart=params.pathStart;let path=params.path;let stepLen=params.stepLen;
    let betaR=params.betaR;let betaM=params.betaM;let phaseR=params.phaseR;let phaseM=params.phaseM;
    let extinction=params.extinction;let sunDir=normalize(u.sunDirIntensity.xyz);
    let atmosphereThickness=max(BODY_ATMOSPHERE_THICKNESS*u.atmosphereColor.x,0.1);
    let atmosphereRadius=uGravityBodyRadius()+atmosphereThickness;let scaleHeight=BODY_ATMOSPHERE_SCALE_HEIGHT;
${sample}
      qaBcOptics[slot].sun=transSun;qaBcOptics[slot].scatter=segmentScatter;qaBcOptics[slot].eligible=1u;
    }
    qaBcOptics[slot].position=samplePos;qaBcOptics[slot].transmission=segmentTransmittance;
  }
  workgroupBarrier();
  if(local.x==12u){
    var transView=vec3f(1.0);var remainingBudget=params.remainingBudget;
    for(var i=0;i<12;i=i+1){
      let k=local.y*12u+u32(i);let optics=qaBcOptics[k];
      if(optics.eligible!=0u){
        let transSun=optics.sun;let segmentScatter=optics.scatter;
${potential[0]}
${budget}
        qaBcPotential[k]=potential;qaBcVisible[k]=select(0u,1u,visible);qaBcRequested[k]=select(1u,0u,visible);
      }
      transView = transView * optics.transmission;
    }
    qaBcTransmission[local.y]=transView;
  }
  workgroupBarrier();
  if(local.x<12u && qaBcRequested[slot]!=0u){
    let samplePos=qaBcOptics[slot].position;
    let sunDir=normalize(u.sunDirIntensity.xyz);
    let sunUp = normalize(samplePos - uBodyCenter());
    let visible = !(intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir) > 0.0);
    qaBcVisible[slot]=select(0u,1u,visible);
  }
  workgroupBarrier();
  if(local.x==12u && valid && admitted){
    var scatter=vec3f(0.0);
    for(var i=0;i<12;i=i+1){let k=local.y*12u+u32(i);
      let potential=qaBcPotential[k];if(qaBcVisible[k]!=0u){scatter = scatter + potential;}
    }
    let atmosphereLayer=AtmosphereTransport(scatter,qaBcTransmission[local.y]);
    var color=baseColor;
    if(!waterContains(uCamPos())){color=qaBcCompose(rd,hit,color,hit.t,true,atmosphereLayer);}
    textureStore(fxColor,pixel,vec4f(color,1.0));
    ${counts?`var queries=0u;for(var i=0u;i<12u;i++){queries+=qaBcRequested[local.y*12u+i];}
    let index=y*dims.x+x;if(index<arrayLength(&qaBcQueryCounts)){qaBcQueryCounts[index]=queries;}`:''}
  }
}
`;
  const code=selector.selectStageModuleSource(source+'\n'+helpers,'qaBoundedCooperativeMain');
  return {source:code,entryPoint:'qaBoundedCooperativeMain',workgroupSize:[16,4,1],pixelsPerWorkgroup:4,
    dispatch:'ceil(width/4),height,1',sourceSha256:pin,horizonPredicate:predicate,
    scope:'OFF mono finite-primary horizon candidate; host canonical outside admission; source-only, no GPU acceptance'};
}
