export const reliefRootReasons=Object.freeze({disabled:1,invalidRadius:2,shellMiss:3,invalidDirection:4,
  initialHit:5,nearHit:6,bracketHit:7,shellExit:8,exhausted:9});

/** QA private integer assignments only; stripping marked insertions restores
 * the canonical root body byte-for-byte. No return/tolerance/step changes. */
export function withReliefRootCompletionWitness(source,selector){
  if(source.includes('qaSolarRoot'))throw Error('Fresh root witness source required');
  const part=selector.functionRange(source,'intersectGlobalReliefDistance');let text=part.text;
  const once=(a,b)=>{if(text.split(a).length!==2)throw Error('Root witness anchor drift: '+a);text=text.replace(a,b);};
  const mark=s=>'/*qaRoot*/'+s+'/*qaRootEnd*/';
  once('  let miss = -1.0;',mark('qaSolarRootReason=0u;qaSolarRootIterations=0u;')+'  let miss = -1.0;');
  for(const [condition,reason]of [['!globalReliefEnabled()',1],['R < 0.5',2],['!(tEnter <= tExit)',3],['!(rdLen > 1.0e-12)',4]]){
    const a='if ('+condition+') { return miss; }';once(a,'if ('+condition+') { '+mark('qaSolarRootReason='+reason+'u;')+'return miss; }');
  }
  for(const [value,reason]of [['t',5],['tNext',6],['tHit',7]])once('    return '+value+';',
    '    '+mark('qaSolarRootReason='+reason+'u;')+'return '+value+';');
  once('for (var i = 0; i < stepLimit; i = i + 1) {','for (var i = 0; i < stepLimit; i = i + 1) {'+mark('qaSolarRootIterations=u32(i)+1u;'));
  once('if (tNext >= tExit - 1.0e-12) { return miss; }',
    'if (tNext >= tExit - 1.0e-12) { '+mark('qaSolarRootReason=8u;')+'return miss; }');
  once('  return miss;\n}', '  '+mark('qaSolarRootReason=9u;')+'return miss;\n}');
  if(text.replace(/\/\*qaRoot\*\/[\s\S]*?\/\*qaRootEnd\*\//g,'')!==part.text)
    throw Error('Root witness changed canonical arithmetic');
  return source.slice(0,part.start)+text+source.slice(part.end)
    +'\nvar<private> qaSolarRootReason:u32;\nvar<private> qaSolarRootIterations:u32;\n';
}
