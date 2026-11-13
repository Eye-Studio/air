import {specializeHeadlampShadow} from '../../shaders/webgpu/headlamp-shadow-specialization.mjs';

/** QA-only module interception; borrows all real RHI layout/pipeline contracts. */
export function createHeadlampSourceDevice({selector,save,mode}){
  if(!['hard','sample4','analytic'].includes(mode))throw TypeError('Fixed headlamp source mode required');
  const rows=[];const tasks=[];
  return {
    rows,flush:()=>Promise.all(tasks),
    wrap(device){return new Proxy(device,{get(d,k){
      if(k==='createShaderModule')return desc=>{
        const code=desc.code;
        if(typeof code!=='string'||!code.includes('fn shadeLocalInternal(')||!code.includes('fn headlampShadow('))
          return d.createShaderModule(desc);
        const entries=['directMain','specularMain'].filter(name=>code.includes('fn '+name+'('));
        if(entries.length!==1)throw Error('One actual local transport stage required');
        const entry=entries[0];
        if(rows.some(r=>r.entry===entry))throw Error('Single immutable headlamp stage source required');
        const variant=selector().selectStageModuleSource(specializeHeadlampShadow(code,selector(),{mode}),entry);
        tasks.push(save('headlamp-'+entry+'-canonical.wgsl',code),save('headlamp-'+entry+'-'+mode+'.wgsl',variant));
        rows.push({entry,mode,canonicalBytes:code.length,variantBytes:variant.length,label:desc.label??null});
        return d.createShaderModule({...desc,code:variant});
      };
      const v=d[k];return typeof v==='function'?v.bind(d):v;
    }});},
  };
}
