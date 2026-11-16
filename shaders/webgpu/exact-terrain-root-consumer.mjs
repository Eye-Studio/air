import {createExactTerrainRootProjection} from '../../engine/render/exact-terrain-root-projection.mjs';

/** OFF primary-only consumer. The caller must bind a completed, leased source
 * generation; uniform checks cannot prove physical resource identity. */
export function createExactTerrainRootConsumer(source,selector){
  if(typeof source!=='string'||!selector?.functionRange||!selector?.maskStageComments
    ||/@group\(2\)/.test(selector.maskStageComments(source)))throw TypeError('Exclusive primary source required');
  const projection=createExactTerrainRootProjection(source,selector);
  const clean=selector.maskStageComments(source),layout=/struct\s+FrameUniforms\s*\{([^}]+)\}/.exec(clean);
  if(!layout)throw Error('Frame layout required');
  const fields=layout[1].split(',').map(x=>x.trim()).filter(Boolean).map(x=>/^([A-Za-z_]\w*)\s*:/.exec(x)?.[1]);
  const root=selector.functionRange(source,'intersectGlobalReliefDistance'),main=selector.functionRange(source,'traceMain');
  const body=selector.functionRange(source,'intersectGravityBodyHit').text;
  if(!body.includes('intersectGlobalRelief(ro, rd, 0.01, 1.0e12)')
    ||selector.functionRange(source,'traceSceneResult').text.includes('intersectWaterSurface(')
    ||selector.functionRange(source,'traceOpaqueSceneResult').text.includes('intersectOrbitalHoops('))
    throw Error('Dry planetary pinhole primary source required');
  const anchor='  let baseUv = proScreenUv(pixel, dims);';
  if(main.text.split(anchor).length!==2)throw Error('Canonical camera entry drift');
  const vectors=Math.ceil(projection.words.length/4),metadataBytes=32+vectors*16;
  const checks=projection.words.map((word,i)=>
    `bitcast<vec4u>(u.${fields[Math.floor(word/4)]}).${'xyzw'[word%4]} != exactTerrainMeta.words[${Math.floor(i/4)}].${'xyzw'[i%4]}`).join('||\n    ');
  const declarations=`
struct ExactTerrainMeta { extent:vec4u,viewport:vec4u,words:array<vec4u,${vectors}>, }
@group(2) @binding(0) var exactTerrainRoots:texture_2d<u32>;
@group(2) @binding(1) var<uniform> exactTerrainMeta:ExactTerrainMeta;
var<private> exactTerrainDistance:f32 = -1.0;
fn exactTerrainLoad(pixel:vec2i,dims:vec2u)->bool {
 if(exactTerrainMeta.extent.z==0u||exactTerrainMeta.extent.w!=1u
   ||any(exactTerrainMeta.extent.xy!=dims)||any(textureDimensions(exactTerrainRoots)!=dims)
   ||any(exactTerrainMeta.viewport!=vec4u(u32(u.resolutionEyeTime.z),0u,vec2u(uResolution())))
   ||any(exactTerrainMeta.viewport.xy>dims)||any(exactTerrainMeta.viewport.zw>dims)
   ||any(pixel<vec2i(exactTerrainMeta.viewport.xy))
   ||any(vec2u(pixel)>=exactTerrainMeta.viewport.xy+exactTerrainMeta.viewport.zw)
   ||uAperture()!=0.0||${checks}){return false;}
 let entry=textureLoad(exactTerrainRoots,pixel,0);
 if(entry.z!=0u||entry.w!=0u){return false;}
 let t=bitcast<f32>(entry.x);
 if(entry.y==1u){
   if((entry.x&0x7f800000u)==0x7f800000u||t<0.01||t>1.0e12){return false;}
 }else if(entry.y!=2u||entry.x!=0xbf800000u){return false;}
 exactTerrainDistance=t;return true;
}
`;
  const replacement=`fn intersectGlobalReliefDistance(ro:vec3f,rd:vec3f,minT:f32,maxT:f32)->f32 {
 return exactTerrainDistance;
}`;
  const modified=source.slice(0,root.start)+replacement+source.slice(root.end);
  const entry=main.text.replace('fn traceMain(','fn exactTerrainRootMain(').replace(anchor,
    '  if(!exactTerrainLoad(pixel,dims)){return;}\n'+anchor);
  const code=selector.selectStageModuleSource(modified+declarations+'\n@compute @workgroup_size(8,8)\n'+entry,'exactTerrainRootMain');
  return Object.freeze({code,entryPoint:'exactTerrainRootMain',metadataBytes,projection,
    layout:Object.freeze([{binding:0,visibility:4,texture:{sampleType:'uint'}},
      {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:metadataBytes}}]),
    packMetadata({uniforms,width,height,viewport,epoch}){
      if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=4096)
        ||!Number.isInteger(epoch)||epoch<=0||epoch>0xffffffff
        ||!Array.isArray(viewport)||viewport.length!==4||!viewport.every(n=>Number.isInteger(n)&&n>=0&&!Object.is(n,-0))
        ||viewport[2]===0||viewport[3]===0||viewport[0]+viewport[2]>width||viewport[1]+viewport[3]>height)
        throw TypeError('Exact extent, viewport and nonzero epoch required');
      const words=projection.pack(uniforms),out=new Uint32Array(metadataBytes/4);
      out.set([width,height,epoch,1,...viewport]);out.set(words,8);return out;
    }});
}
