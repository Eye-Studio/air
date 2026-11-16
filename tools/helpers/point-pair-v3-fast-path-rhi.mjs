import {createHash} from 'node:crypto';
import {addPointPairV3FastPath} from '../../shaders/webgpu/point-pair-v3-fast-path.mjs';
const methods=['buildRayPassWGSL','buildDirectTransportWGSL','buildSpecularTransportWGSL',
  'buildGlassTransportWGSL','buildGlossyTransportWGSL'];
/** Isolated source injection before RHI creation. No runtime registration. */
export function installPointPairV3FastPathRhi(window){
  const original=window?.EngineRayPassManifest,selector=window?.EngineWgslModuleSelector;
  if(!original||typeof selector?.functionRange!=='function')throw Error('Actual ray source host required');
  const sources=new Map();let restored=false;
  function transform(code){
    if(typeof code!=='string')throw TypeError('Actual WGSL required');
    if(!code.startsWith('// pointPairReliefSource:v3-v4-parent1\n')
        ||!code.includes('fn globalReliefTraceSample('))return code;
    if(sources.has(code))return sources.get(code);
    const changed=addPointPairV3FastPath(code,selector);sources.set(code,changed);return changed;
  }
  const wrapper={...original};
  for(const name of methods){
    if(typeof original[name]!=='function')throw Error('Missing source factory: '+name);
    wrapper[name]=function(...args){
      if(restored)throw Error('Restored source injector cannot be reused');
      const result=Reflect.apply(original[name],original,args);
      if(typeof result==='string')return transform(result);
      if(!result||typeof result.files!=='object')throw TypeError('Actual transport graph required');
      const files=Object.fromEntries(Object.entries(result.files).map(([file,code])=>[file,transform(code)]));
      return {...result,files};
    };
  }
  Object.freeze(wrapper);window.EngineRayPassManifest=wrapper;
  return Object.freeze({
    snapshot(){return {defaultEnabled:false,changedSources:sources.size,sources:[...sources].map(([canonical,candidate])=>({
      canonical,candidate,canonicalSha256:createHash('sha256').update(canonical).digest('hex'),
      candidateSha256:createHash('sha256').update(candidate).digest('hex')}))};},
    restore(){if(window.EngineRayPassManifest===wrapper)window.EngineRayPassManifest=original;restored=true;},
  });
}
