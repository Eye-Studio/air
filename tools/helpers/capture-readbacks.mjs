/** Immediate captures may share readbacks only after their previous read settles.
 * Deferred captures own buffers until their particular submitted copy is read.
 */
export function captureReadbacks(shared,bindings,{deferred,allocate}){
  if(!(shared instanceof Map)||!Array.isArray(bindings)||typeof deferred!=='boolean'
    ||new Set(bindings).size!==bindings.length||bindings.some(binding=>!shared.has(binding))
    ||(deferred&&bindings.length&&typeof allocate!=='function'))throw TypeError('Capture readback ownership required');
  return new Map(bindings.map(binding=>{
    const value=deferred?allocate(binding):shared.get(binding);
    if(value==null||(deferred&&value===shared.get(binding)))throw Error('Deferred readback must own its allocation');
    return [binding,value];
  }));
}
