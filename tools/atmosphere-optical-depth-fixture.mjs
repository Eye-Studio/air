import fs from 'node:fs';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { EARTH_AIR, horizonCosine } from './candidates/atmosphere-optical-depth-lut.mjs';

export function buildOpticalDepthFixture() {
  const scope={window:{}};
  vm.runInNewContext(fs.readFileSync(new URL('./candidates/atmosphere-optical-depth-wgsl.js',import.meta.url),'utf8'),scope);
  const ray=scope.window.EngineShaderChunks.webgpuRay;
  const producer=ray.createAtmosphereOpticalDepthProducerWGSL();
  const consumer=ray.createAtmosphereOpticalDepthModelWGSL()+`
@group(0) @binding(0) var<uniform> odLutModel: OdLutModel;
@group(0) @binding(1) var odLutTexture: texture_2d<f32>;
@group(0) @binding(2) var<storage,read> queries: array<vec4f>;
@group(0) @binding(3) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(64) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if(gid.x>=arrayLength(&queries)){return;}
  let query=queries[gid.x];
  let coord=odLutCoordinate(odLutModel,query.x,query.y);
  if(coord.z<0.5){results[gid.x]=vec4f(0.0);return;}
  let size=textureDimensions(odLutTexture);
  let pixel=clamp(coord.xy,vec2f(0.0),vec2f(1.0))*vec2f(size-vec2u(1u));
  let cell=min(vec2u(floor(pixel)),size-vec2u(2u));
  let fraction=clamp(pixel-vec2f(cell),vec2f(0.0),vec2f(1.0));
  let a=textureLoad(odLutTexture,vec2i(cell),0).x;
  let b=textureLoad(odLutTexture,vec2i(cell+vec2u(1u,0u)),0).x;
  let c=textureLoad(odLutTexture,vec2i(cell+vec2u(0u,1u)),0).x;
  let d=textureLoad(odLutTexture,vec2i(cell+vec2u(1u,1u)),0).x;
  let depth=mix(mix(a,b,fraction.x),mix(c,d,fraction.x),fraction.y);
  results[gid.x]=vec4f(depth,1.0,coord.xy);
}
`;
  let seed=0x74a1c32;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  const definitions=[
    {name:'earth-current-four',parameters:EARTH_AIR,samples:4,randomCount:8192,referenceSamples:4},
    {name:'earth-high-quadrature',parameters:EARTH_AIR,samples:128,randomCount:0,referenceSamples:16384},
    {name:'synthetic-smaller-body',parameters:{radius:1000000,thickness:20000,scaleHeight:3000},samples:4,randomCount:4096,referenceSamples:4},
  ];
  const models=definitions.map(item=>{
    const parameters=Object.fromEntries(Object.entries(item.parameters).map(([k,v])=>[k,Math.fround(v)]));
    const queries=[];
    for(let i=0;i<item.randomCount;i++){
      const h=Math.fround(parameters.thickness*random()**2),horizon=horizonCosine(parameters.radius,h);
      const mu=Math.fround(Math.min(1,horizon+1e-5+(1-horizon-1e-5)*random()**2));
      queries.push([h,mu,1,0]);
    }
    for(const fraction of[0,.000001,.001,.01,.1,.5,.999,1])for(const angle of[.001,.01,.05,.1,.25,.5,.75,1]){
      const h=Math.fround(parameters.thickness*fraction),horizon=horizonCosine(parameters.radius,h);
      queries.push([h,Math.fround(horizon+(1-horizon)*angle**2),1,0]);
    }
    queries.push([-1,1,0,0],[parameters.thickness+1,1,0,0],[0,-1.01,0,0],[0,1.01,0,0],[0,-.001,0,0]);
    return{...item,parameters,queries,width:256,height:64};
  });
  return{producer,consumer,models,producerTransmissionBudget:.0002,lookupTransmissionBudget:.002,
    extinction:[10.802e-6,18.558e-6,38.1e-6,76.2e-6],
    scope:'Standalone smooth optical-depth GPU generation/interpolation. NO scene visibility, RHI residency, image, startup or FPS acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.includes('--stage')){
    fs.mkdirSync('dist/tests',{recursive:true});
    fs.writeFileSync('dist/tests/atmosphere-optical-depth-fixture.json',JSON.stringify(buildOpticalDepthFixture()));
    fs.copyFileSync('tools/candidates/atmosphere-optical-depth-lut.mjs','dist/tests/atmosphere-optical-depth-oracle.mjs');
    fs.copyFileSync('tests/atmosphere-optical-depth-gpu.html','dist/tests/atmosphere-optical-depth-gpu.html');
    const { buildOpticalDepthAdmissionFixture } = await import('./optical-depth-admission-fixture.mjs');
    fs.writeFileSync('dist/tests/optical-depth-admission.json',JSON.stringify(await buildOpticalDepthAdmissionFixture()));
    fs.copyFileSync('tests/atmosphere-optical-depth-admission-gpu.html','dist/tests/atmosphere-optical-depth-admission-gpu.html');
    console.log('Staged standalone optical-depth QA into existing dist; no server started.');
  }else console.log(JSON.stringify(buildOpticalDepthFixture()));
}
