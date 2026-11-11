export const ROOT_CONTINUATION_ABI=Object.freeze({stateBytes:96,maxChunkSteps:1024,
  status:Object.freeze({pending:0,hit:1,miss:2,invalid:3})});

function once(text,before,after){
  if(text.split(before).length!==2)throw Error('Canonical root continuation anchor changed: '+before);
  return text.replace(before,after);
}

/** Append an explicit bounded root-state machine, leaving the original API intact.
 * Tags are caller-owned snapshot identity, not proof that bound resources were pinned.
 */
export function createReliefRootContinuationWGSL(source,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function'
    ||/\b(?:ReliefRootState|beginReliefRoot|advanceReliefRoot|saveReliefRoot|seedReliefRoot)\b/.test(source))throw TypeError('Fresh relief root source and functionRange required');
  const range=functionRange(source,'intersectGlobalReliefDistance');
  const signature='fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {';
  if(!range||source.slice(range.start,range.end)!==range.text||!range.text.startsWith(signature))throw Error('Canonical relief root function required');
  const loop='  for (var i = 0; i < stepLimit; i = i + 1) {';
  const tail='  }\n  return miss;\n}';
  if(range.text.split(loop).length!==2||!range.text.endsWith(tail))throw Error('Canonical bounded root loop required');
  const at=range.text.indexOf(loop);
  let prefix=range.text.slice(signature.length,at);
  let body=range.text.slice(at+loop.length,-tail.length);
  if((prefix.match(/return miss;/g)||[]).length!==4||prefix.split('return t;').length!==2
    ||(prefix.match(/^  let stepLimit = [^;\n]+;$/gm)||[]).length!==1
    ||body.split('return tNext;').length!==2||body.split('return tHit;').length!==2
    ||body.split('return miss;').length!==2||/\b(?:break|discard)\b/.test(body))throw Error('Canonical root exits required');
  prefix=prefix.replace(/^  let stepLimit = [^;\n]+;\n/gm,'');
  prefix=once(prefix,'  let miss = -1.0;\n','');
  prefix=prefix.replaceAll('return miss;','return state;');
  prefix=once(prefix,'  var retryConservative = false;',`  var retryConservative = false;
  state.interval=vec4f(tEnter,tExit,rdLen,tangentSpeed);
  state.trace=trace;state.cursor=vec4f(t,f,-1.0,0.0);
  state.control.x=0u;`);
  prefix=once(prefix,'return t;','return saveReliefRoot(state,t,f,trace,retryConservative,t,1u,0u);');
  body=once(body,'return tNext;','return saveReliefRoot(state,t,f,trace,retryConservative,tNext,1u,steps);');
  body=once(body,'return tHit;','return saveReliefRoot(state,t,f,trace,retryConservative,tHit,1u,steps);');
  body=once(body,'return miss;','return saveReliefRoot(state,t,f,trace,retryConservative,-1.0,2u,steps);');
  if(/\breturn\b/.test(prefix.replaceAll('return state;','').replaceAll('return saveReliefRoot(state,t,f,trace,retryConservative,t,1u,0u);','')))
    throw Error('Unsupported root initialization return');
  const stepDeclaration=range.text.match(/^  let stepLimit = [^;\n]+;$/m)[0];
  const seed=prefix+'\n'+stepDeclaration+`\n  var steps=0u;\n  for(var i=0;i<stepLimit;i=i+1){\n    steps++;\n`+body+`\n  }\n  return saveReliefRoot(state,t,f,trace,retryConservative,-1.0,0u,steps);\n`;
  return source+`
// reliefRootContinuation:v1-96B-explicit-pending
struct ReliefRootState {
  rayOrigin:vec4f,
  rayDirection:vec4f,
  interval:vec4f,
  trace:vec4f,
  cursor:vec4f,
  control:vec4u,
}
fn saveReliefRoot(state:ReliefRootState,t:f32,f:f32,trace:vec4f,retry:bool,
  result:f32,status:u32,steps:u32)->ReliefRootState {
  var next=state;next.trace=trace;
  next.cursor=vec4f(t,f,result,select(0.0,1.0,retry));
  next.control.x=status;next.control.y=steps;return next;
}
fn beginReliefRoot(ro:vec3f,rd:vec3f,minT:f32,maxT:f32,epoch:u32,view:u32)->ReliefRootState {
  var state=ReliefRootState(vec4f(ro,minT),vec4f(rd,maxT),vec4f(0.0),vec4f(0.0),
    vec4f(0.0,0.0,-1.0,0.0),vec4u(2u,0u,epoch,view));
  if(epoch==0u){state.control.x=3u;return state;}
${prefix}
  return state;
}
// Keep initialization and the first bounded search in one arithmetic context.
fn seedReliefRoot(ro:vec3f,rd:vec3f,minT:f32,maxT:f32,epoch:u32,view:u32)->ReliefRootState {
  var state=ReliefRootState(vec4f(ro,minT),vec4f(rd,maxT),vec4f(0.0),vec4f(0.0),
    vec4f(0.0,0.0,-1.0,0.0),vec4u(2u,0u,epoch,view));
  if(epoch==0u){state.control.x=3u;return state;}
${seed}
}
fn advanceReliefRoot(state:ReliefRootState,stepBudget:u32,expectedEpoch:u32,expectedView:u32)->ReliefRootState {
  if(expectedEpoch==0u||state.control.z!=expectedEpoch||state.control.w!=expectedView||state.control.x>3u){
    var invalid=state;invalid.control.x=3u;return invalid;
  }
  if(state.control.x!=0u||stepBudget==0u){return state;}
  let ro=state.rayOrigin.xyz;let rd=state.rayDirection.xyz;
  let tEnter=state.interval.x;let tExit=state.interval.y;
  let rdLen=state.interval.z;let tangentSpeed=state.interval.w;
  var trace=state.trace;var t=state.cursor.x;var f=state.cursor.y;
  var retryConservative=state.cursor.w>0.5;var steps=state.control.y;
  for(var chunkStep=0u;chunkStep<min(stepBudget,1024u);chunkStep++){
    if(steps==0xffffffffu){return saveReliefRoot(state,t,f,trace,retryConservative,-1.0,3u,steps);}
    steps++;
${body}
  }
  return saveReliefRoot(state,t,f,trace,retryConservative,-1.0,0u,steps);
}
`;
}
