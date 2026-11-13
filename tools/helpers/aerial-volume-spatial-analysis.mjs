import {analyzeAerialVolumeSnapshot} from './aerial-volume-snapshot-analysis.mjs';

/** Logical image tiles only, not inferred GPU subgroup occupancy or cost. */
export async function analyzeAerialVolumeSpatial(metadata,load){
  const snapshot=structuredClone(metadata),cache=new Map();
  const validated=await analyzeAerialVolumeSnapshot(snapshot,async name=>{
    if(!cache.has(name))cache.set(name,Buffer.from(await load(name)));
    return cache.get(name);
  });
  const raw=cache.get('reasons'),stride=snapshot.resources.reasons.bytesPerRow;
  const encoded=[0,0x3c00,0x4000,0x4200,0x4400,0x4500,0x4600,0x4700,0x4800];
  const {width,height,offset}=validated;
  const reasons=new Uint8Array(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)
    reasons[y*width+x]=encoded.indexOf(raw.readUInt16LE(y*stride+(x+offset)*8));
  const tiles={};
  for(const [tileWidth,tileHeight]of [[2,2],[8,4],[4,8],[8,8]]){
    const result={tileWidth,tileHeight,totalTiles:0,eligibleTiles:0,fallbackTiles:0,mixedTiles:0,
      fallbackPixels:0,eligiblePixelsInsideFallbackTiles:0,reusedPixelsInsideFallbackTiles:0,
      outsidePixelsInsideFallbackTiles:0,fallbackCountHistogram:{}};
    for(let y=0;y<height;y+=tileHeight)for(let x=0;x<width;x+=tileWidth){
      let reused=0,fallback=0,outside=0;
      for(let py=y;py<Math.min(height,y+tileHeight);py++)for(let px=x;px<Math.min(width,x+tileWidth);px++){
        const reason=reasons[py*width+px];
        if(reason===8)outside++;else if(reason===0)reused++;else fallback++;
      }
      result.totalTiles++;if(reused+fallback)result.eligibleTiles++;
      result.fallbackPixels+=fallback;
      result.fallbackCountHistogram[fallback]=(result.fallbackCountHistogram[fallback]??0)+1;
      if(fallback){
        result.fallbackTiles++;if(reused)result.mixedTiles++;
        result.eligiblePixelsInsideFallbackTiles+=reused+fallback;
        result.reusedPixelsInsideFallbackTiles+=reused;
        result.outsidePixelsInsideFallbackTiles+=outside;
      }
    }
    tiles[`${tileWidth}x${tileHeight}`]=result;
  }
  return {name:snapshot.name,width,height,offset,pixels:validated.pixels,reasons:validated.reasons,tiles,
    scope:'Validated actual reason pixels grouped into view-local analysis tiles; not hardware subgroups, timing, or performance acceptance. 8x8 source workgroup mapping is not authenticated here.'};
}
