/** Replace, never add, primary atmosphere. Caller owns frozen identity and
 * submission/validation/discard; borrowed groups retain framegraph selection. */
export function packSolarHistoryFingerprint(sceneFingerprint,uniforms) {
  if(Object.prototype.toString.call(sceneFingerprint)!=='[object Uint8Array]'||!sceneFingerprint.length
    ||!ArrayBuffer.isView(uniforms)||!uniforms.byteLength)
    throw TypeError('Complete scene identity and actual packed uniform bytes required');
  const result=new Uint8Array(8+sceneFingerprint.byteLength+uniforms.byteLength);
  const lengths=new DataView(result.buffer);lengths.setUint32(0,sceneFingerprint.byteLength,true);
  lengths.setUint32(4,uniforms.byteLength,true);result.set(sceneFingerprint,8);
  result.set(new Uint8Array(uniforms.buffer,uniforms.byteOffset,uniforms.byteLength),8+sceneFingerprint.byteLength);
  return result;
}

export function encodeAtmosphereSolarHistory(request,{encoder,sceneBindGroup,atmosphereBindGroup,
  targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX}={}) {
  if(request==null)return false;
  if(typeof request.owner?.encode!=='function')throw TypeError('Prepared solar atmosphere owner required');
  if(viewWidth!==targetWidth||viewHeight!==targetHeight||viewOffsetX!==0)
    throw Error('Solar atmosphere requires full-target mono view');
  const result=request.owner.encode(encoder,{sceneBindGroup,atmosphereBindGroup,fingerprint:request.fingerprint,
    targetWidth,targetHeight,viewOffsetX});
  if(typeof result?.then==='function') {
    result.catch?.(()=>{});throw Error('Solar atmosphere encode must be synchronous');
  }
  return true;
}
