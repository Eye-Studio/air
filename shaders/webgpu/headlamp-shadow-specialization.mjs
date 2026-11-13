export function headlampShadowMode(value){
  if(typeof value!=='number'||!Number.isFinite(value)||!Number.isFinite(Math.fround(value)))
    throw TypeError('Finite F32 shadow method required');
  const method=Math.fround(value);
  return method<.5?'hard':method<2.5?'sample4':'analytic';
}

/** OFF source-bank candidate. Caller must publish a matching method variant
 * atomically; this helper does not change uniforms or choose a fallback. */
export function specializeHeadlampShadow(source,selector,{mode}={}){
  if(!['hard','sample4','analytic'].includes(mode))throw TypeError('Explicit headlamp method variant required');
  if(typeof source!=='string'||typeof selector?.functionRange!=='function'
    ||typeof selector?.maskStageComments!=='function')throw TypeError('WGSL source and selector required');
  const part=selector.functionRange(source,'headlampShadow'),text=part.text;
  const syntax=selector.maskStageComments(text);
  const hard='  if (u.flags0.z < 0.5) {',sample='  if (u.flags0.z < 2.5) {';
  const block=anchor=>{
    if(text.split(anchor).length!==2)throw Error('Canonical headlamp branch drift');
    const start=text.indexOf(anchor),open=start+anchor.length-1;let depth=1,end=open+1;
    for(;end<syntax.length&&depth;end++){
      if(syntax[end]==='{')depth++;else if(syntax[end]==='}')depth--;
    }
    if(depth)throw Error('Unbalanced headlamp branch');
    return {start,end,body:text.slice(open+1,end-1)};
  };
  const a=block(hard),b=block(sample);
  if(a.end>b.start||text.slice(a.end,b.start).trim()!=='')throw Error('Unexpected inter-branch headlamp work');
  const prefix=text.slice(0,a.start),analytic=text.slice(b.end,text.lastIndexOf('}'));
  if(!analytic.trim().startsWith('let lightAngularRadius ='))throw Error('Analytic headlamp boundary drift');
  const selected=prefix+({hard:a.body,sample4:b.body,analytic}[mode])+'\n}';
  if(/\bu\s*\.\s*flags0\s*\.\s*z\b/.test(selector.maskStageComments(selected)))throw Error('Unresolved headlamp method dependency');
  return source.slice(0,part.start)+selected+source.slice(part.end);
}
