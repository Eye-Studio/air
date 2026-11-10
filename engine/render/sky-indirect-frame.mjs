import {describeSkyRadianceField} from './sky-radiance-field-state.mjs';

/** Pure uploaded-frame consistency, not atmosphere/spatial qualification. */
export function matchesSkyIndirectFrame(input,uniforms,view) {
  if(!input||!(uniforms instanceof Float32Array)||uniforms.length!==128)return false;
  const s=describeSkyRadianceField(input.descriptor)?.snapshot,o=input.renderOrigin;
  if(!s||!Array.isArray(o)||o.length!==3||!o.every(Number.isFinite))return false;
  const current=view.renderOrigin??{x:0,y:0,z:0};
  if(o.some((v,i)=>v!==current[['x','y','z'][i]]))return false;
  const values=[[43,s.sunEnabled?s.sunIntensity:0],[44,s.sunEnabled?1:0],[46,s.atmosphereEnabled?1:0],
    [47,s.atmosphereDensity],[48,s.atmosphereThickness],[64,0],[89,s.radius]];
  for(let i=0;i<3;i++)values.push([40+i,s.sunDirection[i]],[56+i,s.bodyCenter[i]-o[i]],[60+i,o[i]]);
  return values.every(([index,value])=>uniforms[index]===Math.fround(value));
}
