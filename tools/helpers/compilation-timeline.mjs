import {createHash} from 'node:crypto';

/** QA-only API intervals, not driver CPU attribution or a cold-cache claim. */
export function compilationTimeline(device,{record,now=()=>performance.now()}){
  const modules=new WeakMap();let serial=0;
  const begin=(kind,details)=>{
    const event={id:serial++,kind,...details,startMs:now()};record(event);
    return (status,error)=>record({...event,endMs:now(),status,...(error?{error:String(error)}:{})});
  };
  const stage=(descriptor,name)=>{
    const s=descriptor[name];return s?{stage:name,entryPoint:s.entryPoint??null,
      module:modules.get(s.module)??null,constants:{...s.constants}}:null;
  };
  return new Proxy(device,{get(target,key){
    if(key==='createShaderModule')return descriptor=>{
      const code=String(descriptor.code),details={label:descriptor.label??'',bytes:Buffer.byteLength(code),
        sha256:createHash('sha256').update(code).digest('hex')};
      const end=begin(key,details);
      try{
        const module=target.createShaderModule(descriptor);modules.set(module,details);
        const info=module.getCompilationInfo.bind(module);
        Object.defineProperty(module,'getCompilationInfo',{value:async()=>{
          const finish=begin('getCompilationInfo',details);
          try{const result=await info();finish('resolved');return result;}
          catch(error){finish('rejected',error);throw error;}
        }});
        end('resolved');return module;
      }catch(error){end('rejected',error);throw error;}
    };
    if(['createComputePipelineAsync','createRenderPipelineAsync','createComputePipeline','createRenderPipeline'].includes(key)){
      if(typeof target[key]!=='function')return undefined;
      return descriptor=>{
        const end=begin(key,{label:descriptor.label??'',stages:['compute','vertex','fragment'].map(n=>stage(descriptor,n)).filter(Boolean)});
        try{
          const result=target[key](descriptor);
          if(key.endsWith('Async'))return Promise.resolve(result).then(value=>{end('resolved');return value;},error=>{end('rejected',error);throw error;});
          end('resolved');return result;
        }catch(error){end('rejected',error);throw error;}
      };
    }
    const value=target[key];return typeof value==='function'?value.bind(target):value;
  }});
}
