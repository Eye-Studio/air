import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {orbitalGlassContinuationWGSL} from '../shaders/webgpu/orbital-glass-continuation.mjs';
import {referenceDielectricInterface as optical} from './dielectric-interface-reference.mjs';
import {referenceOrbitalShellBoundary as boundary} from './orbital-shell-reference.mjs';

const zero=()=>[0,0,0];
export function orbitalInternalCases(){
  const cases=[];
  for(const feature of [1,2])for(const phi of [0,Math.PI/2])for(const angle of [0,.5,1]){
    const radius=Math.fround(feature===1?125:125+.08);
    const point=[radius*Math.cos(phi),radius*Math.sin(phi),0].map(Math.fround);
    const direction=[Math.cos(phi)*Math.cos(angle)*(feature===1?1:-1),
      Math.sin(phi)*Math.cos(angle)*(feature===1?1:-1),Math.sin(angle)].map(Math.fround);
    for(const blocked of [false,true])cases.push({name:`${feature}/${phi}/${angle}/${blocked?'opaque':'clear'}`,
      point,direction,feature,flux:[.2,.4,.8].map(Math.fround),absorption:[.1,1,3].map(Math.fround),
      opaqueT:blocked?Math.fround(.01):-1,status:blocked?3:1,glass:1.5,air:1});
  }
  const base=cases[0];
  cases.push({...base,name:'matched-indices',glass:1,absorption:zero()});
  cases.push({...base,name:'opaque-after-pane',opaqueT:1});
  cases.push({...base,name:'ambiguous-boundary-order',opaqueT:Math.fround(.08),status:2});
  cases.push({...base,name:'unknown-opaque-is-not-a-miss',opaqueT:-2,status:0});
  cases.push({...base,name:'invalid-direction',direction:[2,0,0],status:0});
  cases.push({...base,name:'critical-retains-original-packet',direction:[Math.sqrt(5)/3,0,2/3].map(Math.fround),status:2});
  return cases;
}

export function referenceInternalEvent(c){
  const result={status:c.status,point:c.point,outgoing:zero(),pending:c.direction,
    outgoingFlux:zero(),pendingFlux:c.flux,absorbed:zero(),opaque:zero(),
    distance:0,opticalDistance:0,feature:c.feature};
  if(c.status===0||c.status===2)return result;
  const target=3-c.feature,radius=Math.fround(target===1?125:125+.08);
  const hit=boundary({origin:c.point,direction:c.direction,majorRadius:6571000,radius,
    feature:target===1?'inner':'outer',tMin:0,tMax:.5});
  if(!hit)throw Error('Independent internal boundary missing');
  const distance=c.status===3?c.opaqueT:hit.t;
  const surviving=c.flux.map((v,i)=>v*Math.exp(-c.absorption[i]*distance));
  result.distance=distance;result.opticalDistance=c.glass*distance;
  result.absorbed=c.flux.map((v,i)=>v-surviving[i]);
  if(c.status===3){
    result.point=c.point.map((v,i)=>v+c.direction[i]*distance);
    result.pendingFlux=zero();result.opaque=surviving;
    return result;
  }
  const sample=optical({direction:c.direction,normal:hit.normal.map(v=>-v),etaIncident:c.glass,etaTransmitted:c.air});
  result.point=hit.point;result.feature=target;result.outgoing=sample.transmitted??zero();
  result.pending=sample.reflected;
  result.outgoingFlux=surviving.map(v=>v*sample.transmittance);
  result.pendingFlux=surviving.map(v=>v*sample.fresnel);
  return result;
}

export function buildOrbitalInternalFixture({negative=false}={}){
  const inputs=[],expected=[],names=[];
  for(const c of orbitalInternalCases()){
    const r=referenceInternalEvent(c);
    const values=[
      [r.status,...r.outgoingFlux], [...r.pendingFlux,r.distance*.01],
      [...r.absorbed,r.opticalDistance*.01], [...r.opaque,r.feature],
      [...r.outgoing,r.status], [...r.pending,1],
      [...r.point.map(v=>v*.01),0],
    ];
    values.forEach((value,kind)=>{
      // Flux colors have a separate absolute1e-4 acceptance below: float32
      // wall-distance error is amplified by Beer absorption, not energy loss.
      value=value.map((v,i)=>kind===0&&i>0||kind>=1&&kind<=3&&i<3?v*.01:v);
      const row=Array(88).fill(0);
      row.splice(0,28,...c.point,.001,...c.direction,c.feature,6571000,125,Math.fround(.08),c.glass,
        c.air,c.opaqueT,0,kind,...c.flux,0,...c.absorption,0,...value);
      inputs.push(...row.map(Math.fround));expected.push(value);names.push(`${c.name}/${kind}`);
    });
  }
  const marker='result.pendingFlux = surviving * sample.fresnel;';
  if(orbitalGlassContinuationWGSL.split(marker).length!==2)throw Error('Internal negative seam changed');
  const source=negative?orbitalGlassContinuationWGSL.replace(marker,'result.pendingFlux = vec3f(0.0);'):orbitalGlassContinuationWGSL;
  const shader=`
struct Case {p:vec4f,d:vec4f,g:vec4f,options:vec4f,flux:vec4f,absorption:vec4f,expected:vec4f,pad:array<vec4f,15>,}
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
${source}
@compute @workgroup_size(64) fn seed(){}
@compute @workgroup_size(64) fn expand(){}
@compute @workgroup_size(64) fn lighting(){}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}outputs[2u*id.x]=cases[id.x].expected;
}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}let c=cases[id.x];
  let h=orbitalGlassInternalEvent(c.p.xyz,c.d.xyz,u32(c.d.w),c.g.x,c.g.y,c.g.z,c.p.w,
    c.flux.xyz,c.g.w,c.options.x,c.absorption.xyz,c.options.y,c.options.z);
  var value=vec4f(f32(h.status),h.outgoingFlux);
  if(c.options.w==1.0){value=vec4f(h.pendingFlux,h.glassDistance*.01);}
  if(c.options.w==2.0){value=vec4f(h.absorbedFlux,h.opticalDistance*.01);}
  if(c.options.w==3.0){value=vec4f(h.opaqueFlux,f32(h.feature));}
  if(c.options.w==4.0){value=vec4f(h.outgoing,f32(h.status));}
  if(c.options.w==5.0){value=vec4f(h.pendingDirection,f32(h.pendingMedium));}
  if(c.options.w==6.0){
    let difference=abs(h.outgoingFlux+h.pendingFlux+h.absorbedFlux+h.opaqueFlux-c.flux.xyz);
    value=vec4f(h.point*.01,max(difference.x,max(difference.y,difference.z)));
  }
  if(c.options.w==0.0){value=vec4f(value.x,value.yzw*.01);}
  if(c.options.w>=1.0&&c.options.w<=3.0){value=vec4f(value.xyz*.01,value.w);}
  outputs[2u*id.x+1u]=value;
}`;
  return {format:'direct-continuation-probe-v2',input_stride:352,record_stride:816,shader,inputs,expected,names,negative};
}

export function verifyOrbitalInternalReadback(readback){
  const f=buildOrbitalInternalFixture();
  if(JSON.stringify(readback.names)!==JSON.stringify(f.names)||readback.actual?.length!==f.names.length*2)
    throw Error('Internal readback shape/names changed');
  let maxFluxError=0,maxPointError=0,maxEnergyError=0,maxDistanceError=0;
  const near=(a,b,limit,label)=>{
    if(!Number.isFinite(a)||Math.abs(a-b)>limit)throw Error(`${label}: ${a} != ${b}, limit ${limit}`);
    return Math.abs(a-b);
  };
  for(let i=0;i<f.names.length;i++){
    const kind=i%7,a=readback.actual[2*i+1],e=f.expected[i];
    if(!Array.isArray(a)||a.length!==4)throw Error('Internal readback row');
    for(let j=0;j<4;j++){
      const flux=kind===0&&j>0||kind>=1&&kind<=3&&j<3;
      if(flux)maxFluxError=Math.max(maxFluxError,near(a[j]*100,e[j]*100,1e-4,`flux ${f.names[i]}/${j}`));
      else if((kind===1||kind===2)&&j===3)
        maxDistanceError=Math.max(maxDistanceError,near(a[j]*100,e[j]*100,kind===1?1e-4:1.5e-4,'distance'));
      else if(kind===6&&j<3)maxPointError=Math.max(maxPointError,near(a[j]*100,e[j]*100,1e-4,'point'));
      else if(kind===6)maxEnergyError=Math.max(maxEnergyError,near(a[j],0,2e-7,'energy'));
      else near(a[j],e[j],kind>=4&&j<3?3e-6:0,`metadata/direction ${f.names[i]}/${j}`);
    }
  }
  return {rows:f.names.length,maxFluxError,maxPointError,maxEnergyError,maxDistanceError,
    limits:{flux:1e-4,pointMetres:1e-4,glassDistanceMetres:1e-4,opticalDistanceMetres:1.5e-4,energy:2e-7,direction:3e-6}};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [output,flag,...extra]=process.argv.slice(2);
  if(!output||extra.length||(flag&&flag!=='--drop-pending-negative'))throw Error('Usage: orbital-glass-continuation-fixture.mjs <fresh.json> [--drop-pending-negative]');
  const f=buildOrbitalInternalFixture({negative:!!flag});
  writeFileSync(resolve(output),JSON.stringify(f),{flag:'wx'});console.log(JSON.stringify({cases:f.names.length,negative:f.negative}));
}
