/** Conservative source-derived lane projection for the current all-vec4f
 * FrameUniforms layout. Not a scene/depth/resource identity or an alias analysis.
 * Unsupported layout/access fails closed; callers may retain the full key.
 */
function maskScalarShadows(source) {
  const stack=[],ends=new Map(),scopes=[],parentheses=[],parenEnds=new Map();
  for(let i=0;i<source.length;i++){
    if(source[i]==='{')stack.push(i);
    else if(source[i]==='}')ends.set(stack.pop(),i);
    else if(source[i]==='(')parentheses.push(i);
    else if(source[i]===')')parenEnds.set(parentheses.pop(),i);
  }
  for(const match of source.matchAll(/\b(?:let|const|var)\s+u\b/g)){
    const start=match.index+match[0].lastIndexOf('u'),semicolon=source.indexOf(';',start);
    if([...parenEnds].some(([a,b])=>a<start&&b>start))throw Error('Loop-initializer frame shadows unsupported');
    const open=[...ends.keys()].filter(p=>p<start&&ends.get(p)>start).sort((a,b)=>b-a)[0];
    if(open===undefined||semicolon<0||semicolon>ends.get(open))throw Error('Unsupported local frame shadow');
    if(/\bu\b/.test(source.slice(start+1,semicolon)))throw Error('Uniform reference in shadow initializer unsupported');
    if(/\bu\s*\./.test(source.slice(semicolon+1,ends.get(open))))throw Error('Vector/struct frame shadow unsupported');
    scopes.push([start,ends.get(open)]);
  }
  return source.replace(/\bu\b/g,(word,offset)=>scopes.some(([a,b])=>offset>=a&&offset<b)?' ':word);
}

export function createFrameUniformReadProjection(stages,selector) {
  if(!Array.isArray(stages)||!stages.length||typeof selector?.selectStageModuleSource!=='function'
    ||typeof selector?.maskStageComments!=='function')throw TypeError('Source stages and selector required');
  let layout=null;const words=new Set();
  for(const {source,roots}of stages){
    if(typeof source!=='string'||!Array.isArray(roots)||!roots.length)throw TypeError('Source and dependency roots required');
    const masked=selector.maskStageComments(source);
    const structs=[...masked.matchAll(/\bstruct\s+FrameUniforms\s*\{([^}]*)\}/g)];
    if(structs.length!==1)throw Error('Unique FrameUniforms layout required');
    const fields=structs[0][1].split(',').map(s=>s.trim()).filter(Boolean).map(field=>{
      const match=/^([A-Za-z_]\w*)\s*:\s*vec4f$/.exec(field);
      if(!match)throw Error('Only tightly packed vec4f frame fields supported');return match[1];
    });
    if(!fields.length||fields.length>64||new Set(fields).size!==fields.length)throw Error('Bounded unique frame fields required');
    if(layout&&layout.join(',')!==fields.join(','))throw Error('Frame layout differs across stages');
    layout=fields;
    for(const root of roots){
      let code=selector.maskStageComments(selector.selectStageModuleSource(source,root));
      code=code.replace(/\bvar\s*<\s*uniform\s*>\s*u\s*:\s*FrameUniforms\s*;/g,'');
      code=maskScalarShadows(code);
      code=code.replace(/\bu\s*\.\s*([A-Za-z_]\w*)(?:\s*\.\s*([A-Za-z_]\w*))?/g,(access,field,swizzle)=>{
        const index=fields.indexOf(field);if(index<0)throw Error('Unknown frame field: '+field);
        if(swizzle&&!/^(?:[xyzw]{1,4}|[rgba]{1,4})$/.test(swizzle))throw Error('Unsupported frame swizzle');
        const lanes=swizzle?[...swizzle].map(c=>'xyzw'.includes(c)?'xyzw'.indexOf(c):'rgba'.indexOf(c)):[0,1,2,3];
        for(const lane of lanes)words.add(index*4+lane);
        return ' '.repeat(access.length);
      });
      if(/\bu\b/.test(code))throw Error('Whole frame aliases or unknown uniform access unsupported');
    }
  }
  const selected=Object.freeze([...words].sort((a,b)=>a-b)),wordCount=layout.length*4;
  if(!selected.length)throw Error('No frame reads found');
  return Object.freeze({words:selected,wordCount,
    pack(uniforms){
      if(Object.prototype.toString.call(uniforms)!=='[object Float32Array]'||uniforms.length!==wordCount)
        throw TypeError('Exact packed frame Float32Array required');
      const raw=new Uint32Array(uniforms.buffer,uniforms.byteOffset,wordCount);
      return Uint32Array.from(selected,index=>raw[index]);
    },
  });
}
