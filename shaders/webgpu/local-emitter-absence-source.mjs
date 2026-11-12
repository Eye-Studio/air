const HEADLAMP = `  if (u.playerLightPosIntensity.w > 0.001) {
    let pL = u.playerLightPosIntensity.xyz - pos;
    let pDir = pL / max(length(pL), 0.05);
    let pDiff = max(dot(hit.normal, pDir), 0.0);
    let spot = headlampSpotFactor(pos);
    var pShadow = 1.0;
    if (allowPlayerShadows > 0.5 && pDiff > 0.0001 && spot > 0.0) {
      pShadow = headlampShadow(pos, hit.normal);
    }
    let pLight = pDiff * pShadow * spot * u.playerLightPosIntensity.w * 2.4;
    outCol = outCol + hit.color * u.playerLightColor.xyz * pLight;
  }
`;
const LINES = `  if (lineLightCount() > 0) {
    var lineLightCol = shadeLineLights(pos, hit.normal, hit.color, allowMainShadows);
    if (hit.isCharacter > 0.5) {
      lineLightCol = lineLightCol * 1.8;
    }
    outCol = outCol + lineLightCol;
  }
`;

function mask(source) {
  let out='',depth=0,line=false;
  for(let i=0;i<source.length;i++){
    const c=source[i],n=source[i+1],nl=c==='\n'||c==='\r';
    if(line){if(nl)line=false;out+=nl?c:' ';}
    else if(depth){
      if(c==='/'&&n==='*'){depth++;out+='  ';i++;}
      else if(c==='*'&&n==='/'){depth--;out+='  ';i++;}
      else out+=nl?c:' ';
    }else if(c==='/'&&n==='/'){line=true;out+='  ';i++;}
    else if(c==='/'&&n==='*'){depth=1;out+='  ';i++;}
    else out+=c;
  }
  if(depth)throw Error('Emitter absence unclosed comment');
  return out;
}

function functions(source) {
  const code=mask(source),rows=[];
  for(const m of code.matchAll(/\bfn\s+(\w+)\s*\(/g)){
    if(rows.some(r=>r.name===m[1]))throw Error('Emitter absence duplicate function: '+m[1]);
    const open=code.indexOf('{',m.index);let depth=1,end=open+1;
    if(open<0)throw Error('Emitter absence missing function body');
    for(;end<code.length&&depth;end++){if(code[end]==='{')depth++;if(code[end]==='}')depth--;}
    if(depth)throw Error('Emitter absence unclosed function');
    rows.push({name:m[1],start:m.index,end,text:source.slice(m.index,end)});
  }
  return rows;
}

function flags(value,allowed) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))
    throw TypeError('Emitter absence options required');
  for(const name of ['headlamp','lineLights'])if(value[name]!==undefined&&typeof value[name]!=='boolean')
    throw TypeError('Emitter retention flags must be boolean');
}

/** Explicit OFF source policy. Caller must pair absent source with validated
 * effective uniforms. No registry, resource, shadow-return substitute or live
 * emitter approximation. Both retained returns the original bytes unchanged.
 */
export function buildLocalEmitterAbsenceSource(source,selector,options={}) {
  flags(options,['entryPoint','headlamp','lineLights']);
  const {entryPoint,headlamp=false,lineLights=false}=options;
  if(typeof source!=='string'||source.length>4*1024*1024||!selector
    ||typeof selector.functionRange!=='function'||typeof selector.selectStageModuleSource!=='function'
    ||typeof entryPoint!=='string'||!/^\w+$/.test(entryPoint))throw TypeError('Emitter source, selector and explicit entry point required');
  if(headlamp&&lineLights)return source;
  const rows=functions(source);
  if(!rows.some(r=>r.name===entryPoint))throw Error('Emitter entry point missing');
  if(source.includes('localEmitterAbsenceSource:')||/\blocalEmitterAbsence\w*\b/.test(mask(source)))
    throw Error('Emitter absence collision or reapplication');
  const targets=rows.filter(r=>['shadeLocalInternal','shadeInternal'].includes(r.name));
  if(!targets.length)throw Error('Emitter lighting function missing');
  let result=source;
  for(const r of targets.reverse()){
    const trusted=selector.functionRange(source,r.name);
    if(!trusted||trusted.start!==r.start||trusted.end!==r.end||trusted.text!==r.text)
      throw Error('Emitter selector range drift');
    if(!r.text.startsWith(`fn ${r.name}(ro: vec3f, rd: vec3f, hit: Hit, allowMainShadows: f32, allowPlayerShadows: f32) -> vec3f {`))
      throw Error('Emitter lighting signature drift');
    let text=r.text;
    for(const [block,retain]of [[HEADLAMP,headlamp],[LINES,lineLights]]){
      if(text.split(block).length!==2)throw Error('Emitter canonical block drift');
      if(!retain)text=text.replace(block,'');
    }
    if(!headlamp&&/\b(?:headlampShadow|headlampSpotFactor|playerLightPosIntensity|playerLightColor)\b/.test(mask(text)))
      throw Error('Emitter unexpected headlamp reference');
    if(!lineLights&&/\b(?:lineLightCount|shadeLineLights)\b/.test(mask(text)))throw Error('Emitter unexpected line reference');
    result=result.slice(0,r.start)+text+result.slice(r.end);
  }
  const before=functions(result),pruned=selector.selectStageModuleSource(result,entryPoint);
  if(typeof pruned!=='string')throw Error('Emitter selector output required');
  const after=functions(pruned);
  // Pruning may only delete whole functions, never rewrite live math/globals.
  let cursor=0,expected='';
  const kept=new Set(after.map(r=>r.name));
  if(!kept.has(entryPoint))throw Error('Emitter selector removed entry point');
  for(const r of before){expected+=result.slice(cursor,r.start);if(kept.has(r.name))expected+=r.text;cursor=r.end;}
  expected+=result.slice(cursor);
  if(pruned!==expected)throw Error('Emitter selector changed source rather than pruning');
  const live=mask(pruned);
  for(const r of before)if(!kept.has(r.name)&&new RegExp(`\\b${r.name}\\s*\\(`).test(live))
    throw Error('Emitter selector removed a referenced function');
  return '// localEmitterAbsenceSource:v1\n'+pruned;
}

export function validateLocalEmitterAbsenceUniforms(policy,uniforms) {
  flags(policy,['headlamp','lineLights']);
  if(!uniforms||typeof uniforms!=='object'||Array.isArray(uniforms))throw TypeError('Emitter uniforms required');
  const {playerLightIntensity,lineLightCount}=uniforms,intensity=Math.fround(playerLightIntensity);
  if(typeof playerLightIntensity!=='number'||!Number.isFinite(playerLightIntensity)||!Number.isFinite(intensity)
    ||!Number.isInteger(lineLightCount)||lineLightCount<0||lineLightCount>0xffffffff)
    throw RangeError('Finite F32 intensity and uint32 line count required');
  if(!policy.headlamp&&intensity>Math.fround(.001))throw RangeError('Absent headlamp has live intensity');
  if(!policy.lineLights&&lineLightCount!==0)throw RangeError('Absent lines have live count');
  return true;
}
