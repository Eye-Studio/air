/** Compare exact executed function bodies while allowing the probe entry to be
 * appended before/after derived helpers. No normalization inside functions.
 */
export function canonicalWgslCapture(value,functionRange){
  if(typeof value!=='string'||typeof functionRange!=='function')throw TypeError('WGSL capture source required');
  const functions=[...value.matchAll(/\bfn ([A-Za-z_]\w*)\(/g)].map(match=>({name:match[1],...functionRange(value,match[1])}));
  let declarations=value;
  for(const fn of [...functions].sort((a,b)=>b.start-a.start))declarations=declarations.slice(0,fn.start)+declarations.slice(fn.end);
  return {functions:functions.map(({name,text})=>[name,text]).sort((a,b)=>a[0].localeCompare(b[0])),
    declarations:declarations.replace(/\s+/g,'')};
}
