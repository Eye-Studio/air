/** Replacement dispatch, never an additional atmospheric composition. The
 * caller owns beginFrame/submission/discard/dispose of the borrowed pass. */
export function encodeAtmosphereShadowMap(request,{encoder,sceneBindGroup,atmosphereBindGroup,groupsX,groupsY}={}){
  if(request===null||request===undefined)return false;
  if(typeof request!=='object'||typeof request.owner?.encode!=='function')throw TypeError('Prepared atmospheric shadow owner required');
  const result=request.owner.encode(encoder,{sceneBindGroup,atmosphereBindGroup,receiver:request.receiver,
    shadowView:request.shadowView,dispatch:[groupsX,groupsY,1]});
  if(result!==undefined){
    if(typeof result?.catch==='function')result.catch(()=>{});
    throw Error('Atmospheric shadow encode must be synchronous and return no value');
  }
  return true;
}
