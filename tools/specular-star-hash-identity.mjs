import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
const context=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context,{timeout:1000});
const selector=context.window.EngineWgslModuleSelector;
export function starHashSource(plan){
  const source=plan?.skyOriginalSource,candidate=plan?.skyHashCandidate;
  if(typeof source!=='string'||!source||typeof candidate!=='string'||!candidate||candidate.length>4096)throw Error('Original and candidate hash sources required');
  const old=selector.functionRange(source,'starHash'),replacement=selector.functionRange(candidate,'starHash');
  if(candidate.slice(0,replacement.start).trim()||candidate.slice(replacement.end).trim())throw Error('Candidate has extra declarations');
  const end=source.indexOf('\nfn rotateY(',old.end);
  if(end<0||source.slice(old.end,end).trim())throw Error('Original hash boundary changed');
  const modified=source.slice(0,old.start)+candidate.trim()+'\n'+source.slice(end);
  return modified;
}
export function starHashIdentity(plan){
  const modified=starHashSource(plan);
  const sha=value=>createHash('sha256').update(value).digest('hex');
  return{originalSha256:sha(plan.skyOriginalSource),diagnosticSha256:sha(modified)};
}
