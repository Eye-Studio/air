import {buildAtmosphereSolarAblation} from './atmosphere-solar-ablation.mjs';
import {withReliefHeaderInvocationCache} from '../../shaders/webgpu/relief-header-invocation-cache.mjs';

/** QA device adapter: identical borrowed resources, no new textures or buffers. */
export function createSolarAblationDevice({selector,save,headerCache=false}){
  if(typeof headerCache!=='boolean')throw TypeError('Explicit cache probe mode');
  const modules=new WeakMap(),pipelines=new WeakMap();let mode='canonical',prepared=0;
  const modes=headerCache?['header-cache']:['visibility-bypass','unit-solar-transmission'];
  return {
    select(value){if(!['canonical',...modes].includes(value))throw Error('Unknown solar ablation');mode=value;},
    get prepared(){return prepared;},
    wrap(device){return new Proxy(device,{get(d,k){
      if(k==='createShaderModule')return desc=>{
        const module=d.createShaderModule(desc);
        if(/\bfn atmosphereMain\(/.test(desc.code)&&!desc.code.includes('solarHistoryFrame'))modules.set(module,desc.code);
        return module;
      };
      if(k==='createComputePipelineAsync')return async desc=>{
        const original=await d.createComputePipelineAsync(desc),source=modules.get(desc.compute?.module);
        if(desc.compute?.entryPoint!=='atmosphereMain'||!source)return original;
        if(prepared)throw Error('One canonical atmosphere pipeline required');
        const alternatives={};
        await save('ablation-canonical.wgsl',source);
        for(const variant of modes){
          const built=headerCache?{code:withReliefHeaderInvocationCache(source,selector())}
            :buildAtmosphereSolarAblation(source,selector(),{mode:variant});
          await save('ablation-'+variant+'.wgsl',built.code);
          const module=d.createShaderModule({label:'qa-'+variant,code:built.code});
          const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
          if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
          alternatives[variant]=await d.createComputePipelineAsync({...desc,label:'qa-'+variant,compute:{...desc.compute,module}});
        }
        pipelines.set(original,alternatives);prepared++;return original;
      };
      if(k==='createCommandEncoder')return desc=>{
        const encoder=d.createCommandEncoder(desc);
        return new Proxy(encoder,{get(e,key){
          if(key==='beginComputePass')return options=>{
            const pass=e.beginComputePass(options);
            return new Proxy(pass,{get(p,name){
              if(name==='setPipeline')return pipeline=>{
                const variants=pipelines.get(pipeline);
                return p.setPipeline(variants&&mode!=='canonical'?variants[mode]:pipeline);
              };
              const v=p[name];return typeof v==='function'?v.bind(p):v;
            }});
          };
          const v=e[key];return typeof v==='function'?v.bind(e):v;
        }});
      };
      const v=d[k];return typeof v==='function'?v.bind(d):v;
    }});},
  };
}
