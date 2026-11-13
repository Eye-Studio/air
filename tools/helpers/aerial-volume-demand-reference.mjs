import {createAerialVolumeLayout,aerialVolumeDepth,aerialVolumeSlice,aerialVolumeViewNode}
  from '../../engine/render/aerial-volume-layout.mjs';

/** F64 host reference only. Inputs already encode caller-owned eligibility.
 * Each column produces a prefix, including the upper interpolation bracket.
 * No GPU/F32 mapping equivalence or scene/source authentication is implied. */
export function buildDemand(layout,depths){
  if(!layout||!Object.isFrozen(layout)||!(depths instanceof Float32Array)
    ||typeof SharedArrayBuffer!=='undefined'&&depths.buffer instanceof SharedArrayBuffer)
    throw RangeError('Owned depth array and immutable volume layout required');
  const {width,height,columns,rows,slices,depthSegments,farDistance,depthScale}=layout;
  if(![width,height,columns,rows,slices,depthSegments].every(n=>Number.isSafeInteger(n)&&n>0)
    ||depthSegments>0x7fffffff||slices!==depthSegments+1||columns>width||rows>height
    ||layout.textureWidth!==columns*2||layout.bytes!==columns*rows*slices*32
    ||!Number.isSafeInteger(width*height)||depths.length!==width*height)
    throw RangeError('Inconsistent volume layout/depth extent');
  const normalized=createAerialVolumeLayout({width:1,height:1,tilePixels:1,depthSegments,farDistance,depthScale,
    maxTextureDimension3D:Math.max(2,slices),maxBytes:Number.MAX_SAFE_INTEGER});
  if(normalized.farDistance!==farDistance||normalized.depthScale!==depthScale||normalized.logRange!==layout.logRange
    ||aerialVolumeDepth(layout,depthSegments)!==farDistance)throw RangeError('Depth normalization differs');
  const maxima=new Int32Array(columns*rows).fill(-1);
  // Copy before traversal so caller mutation after this call cannot alter results.
  const input=new Float32Array(depths);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const depth=input[y*width+x];
    if(!Number.isFinite(depth)||depth<=0||depth>farDistance)continue;
    const z=aerialVolumeSlice(layout,depth),node=aerialVolumeViewNode(layout,x,y);
    if(z===null||!Number.isFinite(z)||!node)throw RangeError('Unsupported host mapping');
    const upper=Math.min(depthSegments,Math.floor(Math.max(0,Math.min(depthSegments,z)))+1);
    const low=node.map(Math.floor),high=[Math.min(columns-1,low[0]+1),Math.min(rows-1,low[1]+1)];
    for(const cx of [low[0],high[0]])for(const cy of [low[1],high[1]]){
      const at=cy*columns+cx;maxima[at]=Math.max(maxima[at],upper);
    }
  }
  return maxima;
}
