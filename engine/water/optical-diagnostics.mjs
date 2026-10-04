const linearColors={camera:[1,.15,.55],field:[1,.45,.05],pose:[1,.85,.1],dimensions:[.85,.2,1],
  liquid:[1,.2,.2],exhausted:[.15,.75,1],capInterval:[.1,1,.1],capBoundary:[.1,.1,1],
  coarseInterval:[1,1,.1],medium:[.8,.1,1],mediumFloor:[.35,1,.75],
  mediumWall:[.4,.3,1],mediumGlass:[1,.4,.7],mediumContinuity:[.7,.8,.15],
  continuityGlass:[.2,.55,.25],continuityWater:[.55,.2,.25],unknown:[1,0,1]};
const srgb=x=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055));
export const GLASS_DIAGNOSTIC_COLORS=Object.freeze(Object.fromEntries(Object.entries(linearColors)
  .map(([name,color])=>[name,Object.freeze(color.map(srgb))])));

/** UNORM inspection only. Exact diagnostic colors are an error signal, not image quality proof. */
export function countGlassOpticalDiagnostics(bytes){
  if(!(bytes instanceof Uint8Array||bytes instanceof Uint8ClampedArray)||bytes.length%4!==0){
    throw TypeError('optical diagnostics require RGBA byte pixels');
  }
  const diagnostics=Object.fromEntries(Object.keys(GLASS_DIAGNOSTIC_COLORS).map(name=>[name,0]));
  let invalidPixels=0,exhaustedPixels=0;const samples=[];
  for(let i=0;i<bytes.length;i+=4){
    if(bytes[i+3]!==255)continue;
    for(const [name,color] of Object.entries(GLASS_DIAGNOSTIC_COLORS)){
      if(!color.every((value,lane)=>Math.abs(bytes[i+lane]-value)<=1))continue;
      diagnostics[name]++;
      if(samples.length<16)samples.push({pixelIndex:i/4,family:name});
      if(name==='exhausted')exhaustedPixels++;else invalidPixels++;
      break;
    }
  }
  return {diagnostics,invalidPixels,exhaustedPixels,samples};
}
