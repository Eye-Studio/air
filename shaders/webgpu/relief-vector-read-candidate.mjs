/** OFF candidate. Both bindings MUST alias the same immutable buffer range. */
export function validateReliefVectorAlias(scalar,vector){
  if(!scalar?.buffer||scalar.buffer!==vector?.buffer||
    !Number.isSafeInteger(scalar.offset)||scalar.offset<0||scalar.offset%16||
    !Number.isSafeInteger(scalar.size)||scalar.size<16||scalar.size%16||
    scalar.offset!==vector.offset||scalar.size!==vector.size){
    throw Error('Identical explicit16B-aligned relief buffer ranges required');
  }
}

export function buildReliefVectorReadStage(stage,selector){
  if(typeof stage?.code!=='string'||typeof selector?.functionRange!=='function'||
    typeof selector?.maskStageComments!=='function'||stage.bindGroups?.length!==3){
    throw Error('Canonical three-group Solar stage and selector required');
  }
  const masked=selector.maskStageComments(stage.code);
  if(/@group\(3\)|\bglobalReliefVectors\b/.test(masked))throw Error('Vector alias namespace/group collision');
  const range=selector.functionRange(stage.code,'globalReliefPointVector');
  const expected='fn globalReliefPointVector(offset: u32) -> vec4f {\n'+
    '  return vec4f(globalRelief[offset], globalRelief[offset + 1u], globalRelief[offset + 2u], globalRelief[offset + 3u]);\n}';
  if(range.text!==expected)throw Error('Canonical PointVector changed');
  const replacement=expected.replace('\n  return',`\n  let scalarCount = arrayLength(&globalRelief);
  if (offset % 4u == 0u && offset < scalarCount) {
    if (scalarCount - offset >= 4u && offset / 4u < arrayLength(&globalReliefVectors)) {
      return globalReliefVectors[offset / 4u];
    }
  }
  return`);
  const code=stage.code.slice(0,range.start)+replacement+stage.code.slice(range.end)+
    '\n@group(3) @binding(0) var<storage, read> globalReliefVectors: array<vec4f>;\n';
  return {...stage,code,bindGroups:[...structuredClone(stage.bindGroups),{entries:[{
    binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:16},
  }]}]};
}
