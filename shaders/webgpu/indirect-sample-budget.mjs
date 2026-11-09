import {createIndirectSampleBudgetWGSL} from '../../engine/render/indirect-sample-budget.mjs';

function once(source,from,to){
  if(source.split(from).length!==2)throw Error('Indirect sample budget source drift: '+from);
  return source.replace(from,to);
}

/** Preserve allocation/dispatch upper bounds and exact geometry/lighting queries.
 * Pack active lanes contiguously so fewer samples mean fewer active GPU waves. */
export function specializeIndirectSampleBudget(request,count=4){
  if(![1,2,4].includes(count))throw RangeError('Indirect sample count must be 1, 2 or 4');
  if(count===4)return request;
  const {entryPoint}=request;
  let code=request.code;
  if(entryPoint==='bodyQueryMain')return request;
  for(const [from,to]of [
    ['indirectSkyTile.size.x * indirectSkyTile.size.y * 4u',`indirectSkyTile.size.x * indirectSkyTile.size.y * ${count}u`],
    ['indirectSkyState.pixels[lane / 4u]',`indirectSkyState.pixels[lane / ${count}u]`],
    ['let lane = index * 4u + u32(i);',`let lane = index * ${count}u + u32(i);`],
    ['let lane = index * 4u + i;',`let lane = index * ${count}u + i;`],
  ])if(code.includes(from))code=once(code,from,to);
  if(entryPoint==='indirectSkyClassifyMain'){
    code=once(code,'for (var i = 0; i < 4; i = i + 1)',`for (var i = 0; i < ${count}; i = i + 1)`);
    code=once(code,'pathCosineSample(pixel, tick, u32(i))','pathCosineSample(pixel, tick, budgetStratum(pixel, tick, u32(i)))');
    if(/\bfn\s+budgetStratum\b/.test(code))throw Error('Indirect sample budget namespace collision');
    code+='\n'+createIndirectSampleBudgetWGSL(count);
  }else if(entryPoint==='indirectSkyResolveMain'){
    code=once(code,'for (var i = 0u; i < 4u; i = i + 1u)',`for (var i = 0u; i < ${count}u; i = i + 1u)`);
    code=once(code,'color = color + p.diffuse.rgb * indirect * 0.25;',
      `color = color + p.diffuse.rgb * indirect * ${count===1?'1.0':'0.5'};`);
  }
  return code===request.code?request:{...request,code};
}
