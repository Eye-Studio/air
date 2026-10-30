import { writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createOpticalDepthModel, exteriorQuery, referenceCompleteOpticalDepth } from './candidates/complete-optical-depth-model.mjs';
import { createOpticalDepthProducerWGSL, createOpticalDepthConsumerWGSL,
  OPTICAL_DEPTH_MODEL_VERSION } from '../shaders/webgpu/atmosphere-optical-depth.mjs';
import { COMPLETE_OPTICAL_DEPTH_QUERY_ENTRY } from './candidates/complete-optical-depth-query.mjs';

const [directory, ...extra] = process.argv.slice(2);
if (!directory || extra.length) throw Error('Expected existing served dist directory');
const target=join(resolve(directory),'tests'); await mkdir(target,{recursive:true});
const definitions=[
  {name:'Earth',radius:6371000,thickness:80000,scaleHeight:8000},
  {name:'Compact',radius:100000,thickness:20000,scaleHeight:4000},
  {name:'Mars-scale',radius:3389500,thickness:80000,scaleHeight:11000},
  {name:'Moon-radius synthetic atmosphere',radius:1737400,thickness:20000,scaleHeight:4000},
];
async function asset(name,bytes) {
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const path=`complete-od-${name}.${sha256.slice(0,12)}.bin`;
  await writeFile(join(target,path),bytes);return {path,bytes:bytes.byteLength,sha256};
}
const models=[];
for(const definition of definitions) {
  const model=createOpticalDepthModel({...definition,width:256,height:128,samples:128});
  if(model.version!==OPTICAL_DEPTH_MODEL_VERSION)throw Error('CPU/GPU model version mismatch');
  const pairs=[],labels=[];
  const add=(h,mu,label)=>{pairs.push(Math.fround(h),Math.fround(mu));labels.push(label);};
  for(const h of [-model.radius,-model.radius*.75,-12000,-1,-.01,0,.01,1,100,1000,
    model.thickness*.25,model.thickness*.75,model.thickness-.01,model.thickness,
    model.thickness+.01,model.thickness*2,model.radius,model.radius*10]) {
    if(h < -model.radius)continue;
    for(const mu of [-1,-.95,-.5,-.05,0,.05,.5,.95,1])add(h,mu,'radial-domain');
    if(h>=0) {
      const horizon=-Math.sqrt(h*(2*model.radius+h))/(model.radius+h);
      for(const delta of [-2e-5,-1e-7,0,1e-7,2e-5])add(h,Math.max(-1,Math.min(1,horizon+delta)),'surface-horizon');
    }
    if(h>model.thickness) {
      const r=model.radius+h,top=model.radius+model.thickness;
      const horizon=-Math.sqrt((r-top)*(r+top))/r;
      for(const delta of [-2e-5,-1e-7,0,1e-7,2e-5])add(h,Math.max(-1,Math.min(1,horizon+delta)),'shell-horizon');
    }
  }
  for(const h of [model.thickness-.01,model.thickness,model.thickness+.01])
    for(const mu of [-.001,-.0002,-.0001,-1e-6,-1e-8,0,1e-8,1e-6,.0001])add(h,mu,'top-boundary-zero-path');
  let seed=0x705a0d;
  const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};
  for(let i=0;i<256;i++) {
    const query=exteriorQuery(model,random(),random()); add(query.h,query.mu,'exterior-map');
  }
  const queries=new Float32Array(pairs),references=[];
  for(let i=0;i<labels.length;i++) {
    const h=queries[i*2],mu=queries[i*2+1];
    const depth=referenceCompleteOpticalDepth(model,h,mu,16384);
    if(!(depth>=0&&Number.isFinite(depth)))throw Error('Nonfinite independent reference');
    references.push({h,mu,depth,transmission:[10.802e-6,18.558e-6,38.100e-6].map(beta=>Math.exp(-beta*depth)),label:labels[i]});
  }
  models.push({name:definition.name,model,queries:await asset('queries',new Uint8Array(queries.buffer)),
    references:await asset('references',new TextEncoder().encode(JSON.stringify(references)))});
}
const manifest={version:3,width:256,height:128,samples:128,maxTransmissionError:.003,
  wideExtinction:[1e-6,1e-5,1e-4,.001],
  producer:await asset('producer',new TextEncoder().encode(createOpticalDepthProducerWGSL())),
  consumer:await asset('consumer',new TextEncoder().encode(createOpticalDepthConsumerWGSL()+COMPLETE_OPTICAL_DEPTH_QUERY_ENTRY)),
  models,scope:'Complete finite-shell smooth-medium GPU numeric check against independent 16384-midpoint CPU integration; not terrain visibility, real scene HDR, compilation speed or FPS acceptance'};
await writeFile(join(target,'complete-optical-depth.json'),JSON.stringify(manifest,null,2));
await copyFile(new URL('../tests/complete-optical-depth-gpu.html',import.meta.url),join(target,'complete-optical-depth-gpu.html'));
console.log(JSON.stringify({models:models.map(m=>({name:m.name,queryCount:m.queries.bytes/8})),scope:manifest.scope}));
