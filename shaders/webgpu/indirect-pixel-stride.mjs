/** View-local sparse pixels retain the full uploaded camera/resolution. Only
 * the bounded execution grid changes; do not downsample metric ray distances. */
export function specializeIndirectPixelStride(request,stride=1){
  if(![1,2].includes(stride))throw RangeError('Indirect pixel stride must be 1 or 2');
  if(stride===1)return request;
  if(!['indirectSkyClassifyMain','indirectSkyResolveMain'].includes(request.entryPoint))return request;
  const before='return proPixelCoord(vec3u(indirectSkyTile.origin + vec2u(index % indirectSkyTile.size.x,index / indirectSkyTile.size.x),0u));';
  if(request.code.split(before).length!==2)throw Error('Sparse indirect pixel mapping drift or double specialization');
  const after=`return proPixelCoord(vec3u((indirectSkyTile.origin + vec2u(index % indirectSkyTile.size.x,index / indirectSkyTile.size.x)) * ${stride}u,0u));`;
  return {...request,code:request.code.replace(before,after)};
}
