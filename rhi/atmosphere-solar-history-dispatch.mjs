/** Replace, never add, primary atmosphere. Caller owns frozen identity and
 * submission/validation/discard; borrowed groups retain framegraph selection. */
let nextContentOwner = 1;
export function createSceneContentFingerprint(sceneBuffers,{maxBytes=32*1024*1024,getTargetIdentity=null,getTextureIdentity=null}={}) {
  if(typeof sceneBuffers?.enableContentTracking!=='function'||typeof sceneBuffers?.getContentIdentity!=='function')
    throw TypeError('RHI-owned content tracker required');
  if(getTargetIdentity!==null&&typeof getTargetIdentity!=='function')throw TypeError('Target identity provider required');
  if(getTextureIdentity!==null&&(typeof getTextureIdentity!=='function'||!getTargetIdentity))
    throw TypeError('Texture identity requires owned target identity');
  if(nextContentOwner>=Number.MAX_SAFE_INTEGER)throw Error('Content owner identity exhausted');
  sceneBuffers.enableContentTracking({maxBytes});const owner=nextContentOwner++;
  return Object.freeze({isReady(){
    return sceneBuffers.getContentIdentity()!=null&&(!getTargetIdentity||getTargetIdentity()!=null)
      &&(!getTextureIdentity||getTextureIdentity()!=null);
  },pack(sceneKey){
    if(Object.prototype.toString.call(sceneKey)!=='[object Uint8Array]'||!sceneKey.byteLength||sceneKey.byteLength>1024*1024
      ||Object.prototype.toString.call(sceneKey.buffer)==='[object SharedArrayBuffer]')
      throw TypeError('Bounded private scene identity bytes required');
    const identity=sceneBuffers.getContentIdentity();
    if(!identity||!Number.isSafeInteger(identity.generation)||identity.generation<1)
      throw Error('Scene content identity unavailable or untracked GPU producer');
    const target=getTargetIdentity?.();
    if(getTargetIdentity&&(!target||!Number.isSafeInteger(target.generation)||target.generation<0
      ||!Number.isSafeInteger(target.width)||target.width<1||!Number.isSafeInteger(target.height)||target.height<1))
      throw Error('Render target identity unavailable');
    const texture=getTextureIdentity?.();
    if(getTextureIdentity&&(!texture||!Number.isSafeInteger(texture.generation)||texture.generation<0))
      throw Error('Scene texture identity unavailable');
    const prefix=getTextureIdentity?56:getTargetIdentity?48:24;
    const packed=new Uint8Array(prefix+sceneKey.byteLength),header=new DataView(packed.buffer);
    header.setUint32(0,getTextureIdentity?0x53434e33:getTargetIdentity?0x53434e32:0x53434e31,true);header.setUint32(4,sceneKey.byteLength,true);
    header.setFloat64(8,owner,true);header.setFloat64(16,identity.generation,true);
    if(getTargetIdentity){header.setFloat64(24,target.generation,true);header.setFloat64(32,target.width,true);header.setFloat64(40,target.height,true);}
    if(getTextureIdentity)header.setFloat64(48,texture.generation,true);
    packed.set(sceneKey,prefix);
    return packed;
  }});
}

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
  const options={sceneBindGroup,atmosphereBindGroup,fingerprint:request.fingerprint,targetWidth,targetHeight,viewOffsetX};
  const result=request.submission
    ?request.submission.encode(request.owner,encoder,options):request.owner.encode(encoder,options);
  if(typeof result?.then==='function') {
    result.catch?.(()=>{});throw Error('Solar atmosphere encode must be synchronous');
  }
  return true;
}
