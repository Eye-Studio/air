/** OFF source candidate. Cache only immutable readonly packet validation within
 * one invocation; never cache terrain values, ray results or across frames. */
export function withReliefHeaderInvocationCache(source,selector){
  if(typeof source!=='string'||typeof selector?.functionRange!=='function'
    ||typeof selector?.maskStageComments!=='function')throw TypeError('WGSL source and selector required');
  const syntax=selector.maskStageComments(source);
  if(/\bairReliefHeaderInvocationState\b/.test(syntax))throw Error('Relief validation cache namespace collision');
  if(!/var\s*<\s*storage\s*,\s*read\s*>\s*globalRelief\s*:\s*array\s*<\s*f32\s*>/.test(syntax))
    throw Error('Immutable readonly global relief storage required');
  const part=selector.functionRange(source,'globalReliefEnabled');
  if(part.text.trim()!=='fn globalReliefEnabled() -> bool {\n  return globalReliefHeaderOk();\n}')
    throw Error('Canonical relief-enabled wrapper drift');
  selector.functionRange(source,'globalReliefHeaderOk');
  const replacement=`fn globalReliefEnabled() -> bool {
  if (airReliefHeaderInvocationState == 0u) {
    airReliefHeaderInvocationState = select(1u, 2u, globalReliefHeaderOk());
  }
  return airReliefHeaderInvocationState == 2u;
}`;
  return source.slice(0,part.start)+replacement+source.slice(part.end)
    +'\n// Private zero initialization is per invocation, not per workgroup/frame.\n'
    +'var<private> airReliefHeaderInvocationState:u32;\n';
}
