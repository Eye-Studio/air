export const RASTER_SEED_FRAME_FIELDS=Object.freeze([
  ['resolutionEyeTime',0],['camPosFov',4],['camAnglesApertureFocus',8],['bodyCenterRadius',56],['renderOriginPad',60],
  ['terrainTile',68],['cameraForward',72],['cameraRight',76],['cameraUp',80],['characterParams',88],
  ['orbitalDetail',104],['prevCamRight',116]
].map(Object.freeze));
export const RASTER_SEED_META_BYTES=(2+RASTER_SEED_FRAME_FIELDS.length)*16;
const epoch=n=>Number.isSafeInteger(n)&&n>0&&n<=0xffffffff;
function describe({uniforms,targetWidth,targetHeight,viewport,sourceGeneration,targetGeneration,viewSlot,enabled=true}={}){
  if(!(uniforms instanceof Float32Array)||uniforms.length!==124||!uniforms.every(Number.isFinite)
    ||typeof SharedArrayBuffer!=='undefined'&&uniforms.buffer instanceof SharedArrayBuffer
    ||![targetWidth,targetHeight].every(n=>Number.isSafeInteger(n)&&n>0&&n<=16384)
    ||!epoch(sourceGeneration)||!epoch(targetGeneration)||!Number.isSafeInteger(viewSlot)||viewSlot<0||viewSlot>=8||typeof enabled!=='boolean')
    throw TypeError('Bounded owned pinhole seed frame required');
  const v=viewport;
  if(!v||![v.x,v.y,v.width,v.height].every(Number.isSafeInteger)||v.x<0||v.y!==0||v.width<1||v.height<1
    ||v.x+v.width>targetWidth||v.height>targetHeight||uniforms[0]!==v.width||uniforms[1]!==v.height||uniforms[2]!==v.x||uniforms[10]!==0)
    throw RangeError('Matching pinhole viewport required');
  if(!(uniforms[7]>0&&uniforms[7]<170&&uniforms[89]>=1e5&&uniforms[89]+uniforms[59]>0)
    ||!(Math.hypot(...[0,1,2].map(k=>uniforms[4+k]-uniforms[56+k]))>0))throw RangeError('Planetary pinhole frame required');
  const basis=[72,76,80].map(at=>Array.from(uniforms.subarray(at,at+3)));
  for(let i=0;i<3;i++)for(let j=i;j<3;j++)if(Math.abs(basis[i].reduce((s,v,k)=>s+v*basis[j][k],0)-(i===j?1:0))>2e-5)
    throw RangeError('Orthonormal seed view required');
  const words=new Uint32Array(RASTER_SEED_META_BYTES/4),bits=new Uint32Array(uniforms.buffer,uniforms.byteOffset,uniforms.length);
  words.set([targetWidth,targetHeight,enabled?1:0,0]);words.set([v.x,v.y,v.width,v.height],4);
  for(let i=0;i<RASTER_SEED_FRAME_FIELDS.length;i++)words.set(bits.subarray(RASTER_SEED_FRAME_FIELDS[i][1],RASTER_SEED_FRAME_FIELDS[i][1]+4),8+i*4);
  return {words,sourceGeneration,targetGeneration,viewSlot};
}

/** Snapshot/check only. Epochs must come from the real source/target owners;
 * this helper does not certify geometry or grant authority to arbitrary seeds. */
export function captureRasterSeedFrame(input){
  const captured=describe(input);
  return Object.freeze({
    metadata:()=>captured.words.slice(),
    matches(current){
      let next;try{next=describe(current);}catch{return false;}
      return next.sourceGeneration===captured.sourceGeneration&&next.targetGeneration===captured.targetGeneration
        &&next.viewSlot===captured.viewSlot&&next.words.every((v,i)=>v===captured.words[i]);
    }
  });
}
