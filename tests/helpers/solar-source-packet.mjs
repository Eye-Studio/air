import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../../rhi/webgpu-uniforms.js',import.meta.url),'utf8');
const gate='uniformData[43] = frame.enableSun > 0.5 ? frame.sunIntensity : 0;';
const scopes=new Map();
function writer(legacy) {
  if(!scopes.has(legacy)) {
    if(source.split(gate).length!==2)throw Error('Solar source packet gate changed');
    const window={};
    vm.runInNewContext(legacy?source.replace(gate,'uniformData[43] = frame.sunIntensity;'):source,{window});
    scopes.set(legacy,window.EngineWebGPUUniforms.writeWebGPUUniforms);
  }
  return scopes.get(legacy);
}

/** Real browser packet writer; legacy is an explicit one-line negative control. */
export function solarSourcePacket(overrides={}, {legacy=false}={}) {
  const xyz={x:0,y:0,z:0},rgb={r:1,g:1,b:1};
  const frame={sunDir:{x:0,y:1,z:0},sunIntensity:36,enableSun:1,
    enableAtmosphere:1,atmosphereDensity:1,atmosphereThickness:1,
    sunAngularRadius:.00465,playerLightPos:xyz,playerLightColor:rgb,
    lightColor:rgb,atmosphereColor:rgb,...overrides};
  const uniformData=new Float32Array(128);let writes=0;
  writer(legacy)({device:{queue:{writeBuffer(){writes++;}}},buffer:{},uniformData,frame,
    view:{camPos:xyz,bodyCenter:xyz,resolutionWidth:64,resolutionHeight:32},
    viewCameraBasis:()=>({forward:xyz,right:xyz,up:xyz}),terrainTileUniform:[0,0,0,0]});
  if(writes!==1)throw Error('Expected one real frame upload');
  return {frame,uniformData};
}
