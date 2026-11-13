/** QA-only cost selection. Full angular-disc coverage is NOT transport quality
 * or terrain visibility certification. Rejected views keep canonical atmosphere. */
export function installFullBodyAerialCostPolicy(window){
  const original=window?.EngineAerialFieldPolicy;
  if(typeof original?.chooseAerialField!=='function')throw TypeError('Actual aerial policy required');
  let considered=0,admitted=0,rejected=0;
  const replacement=Object.freeze({...original,chooseAerialField(input){
    const allowed=original.chooseAerialField(input);
    if(typeof allowed!=='boolean')throw TypeError('Synchronous Boolean aerial policy required');
    considered++;
    const result=allowed&&input.bodyCoverage===1;
    if(result)admitted++;else rejected++;
    return result;
  }});
  window.EngineAerialFieldPolicy=replacement;
  return Object.freeze({receipt:()=>Object.freeze({kind:'qa-full-body-cost-only',considered,admitted,rejected,
    defaultChanged:false,qualityCertified:false})});
}
