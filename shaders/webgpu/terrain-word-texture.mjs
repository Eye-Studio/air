/** Current single-point source: move ONLY the four payload taps into their true
 * two-dimensional grid. Keep descriptors, capacity checks and all math intact. */
export function createPointHeightTextureSource(source,functionRange,{binding=19}={}){
  if(typeof source!=='string'||source.length>2**22||typeof functionRange!=='function'
      ||source.split('// singlePointReliefSource:v3-parent1-no-camera\n').length!==2
      ||source.split('// pointSampleFusion:v3-single-invocation\n').length!==2
      ||!Number.isSafeInteger(binding)||binding<0||binding>999)throw TypeError('Point texture requires current fused single-point source');
  if(/\bterrainPointHeight\w*\b/.test(source)
      ||new RegExp(`@group\\s*\\(\\s*0\\s*\\)\\s*@binding\\s*\\(\\s*${binding}\\s*\\)`).test(source)
      ||new RegExp(`@binding\\s*\\(\\s*${binding}\\s*\\)\\s*@group\\s*\\(\\s*0\\s*\\)`).test(source))
    throw Error('Point texture name/binding collision');
  const range=functionRange(source,'pointHeightSample');
  if(source.slice(range.start,range.end)!==range.text||!range.text.includes('arrayLength(&globalRelief)'))
    throw Error('Point texture canonical sampler/capacity drift');
  let replacement=range.text;
  for(const [x,y]of [['a','a'],['b','a'],['a','b'],['b','b']]){
    const before=`globalRelief[offset + ${y}.y * size.x + ${x}.x]`;
    if(replacement.split(before).length!==2)throw Error('Point texture canonical tap drift');
    replacement=replacement.replace(before,`textureLoad(terrainPointHeight, vec2i(vec2u(${x}.x, ${y}.y)), 0).r`);
  }
  return Object.freeze({source:'// terrainPointTexture:v1-exact-grid\n'+source.slice(0,range.start)+replacement+source.slice(range.end)
    +`\n@group(0) @binding(${binding}) var terrainPointHeight: texture_2d<f32>;\n`,
    binding,format:'r32float',replacedLoads:4});
}
