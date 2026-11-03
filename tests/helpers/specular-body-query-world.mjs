import { splitSpecularBodyQuery } from './specular-body-query-split.mjs';
import { createFrameSourceVariant } from './frame-source-variant.mjs';

export async function prepareSpecularBodyQueryWorld(state, metadata, onStatus) {
  const { device, tap, sources, signal, transportSwitch } = state;
  const bank = tap?.lastWorldArgs?.[1];
  if (!bank?.pipelines?.specularExpand) throw Error('Wait for complete reflection pipelines');
  const pipelineMap = bank.pipelines;
  const originalStages = new Map(metadata.originalStages.map(stage=>[stage.id,pipelineMap[stage.id]]));
  const assertSource = () => {
    signal.throwIfAborted();
    if(tap.lastWorldArgs?.[1]?.pipelines!==pipelineMap
        || [...originalStages].some(([id,pipeline])=>pipelineMap[id]!==pipeline))
      throw Error('Source bank changed during body-query preparation');
  };
  const selector = window.EngineWgslModuleSelector;
  if (!selector?.functionRange) throw Error('Shared module selector missing');
  const files = {};
  for (const stage of metadata.originalStages) {
    const captured = sources.get(originalStages.get(stage.id));
    if (!captured || captured.entryPoint !== 'specularMain'
        || captured.constants && Object.keys(captured.constants).length) throw Error('Missing exact source: ' + stage.id);
    files[stage.file] = captured.code;
  }
  const graph = splitSpecularBodyQuery({files,manifest:metadata.manifest}, selector);
  const originalExpand = originalStages.get('specularExpand');
  const code = graph.files['specular-body-query.wgsl'];
  const module = device.createShaderModule({code,label:'world-body-query'});
  const info = await module.getCompilationInfo();
  if (info.messages.some(m=>m.type==='error')) throw Error(JSON.stringify(info.messages));
  assertSource();onStatus({compiling:'world-body-query',bytes:code.length});
  const start = performance.now();
  device.pushErrorScope('validation');
  let body, validation;
  let pending;
  try { pending = device.createComputePipelineAsync({label:'world-body-query',
    layout:device.createPipelineLayout({bindGroupLayouts:[0,1,2].map(i=>originalExpand.getBindGroupLayout(i))}),
    compute:{module,entryPoint:'specularMain'}}); }
  catch(error) { await device.popErrorScope(); throw error; }
  const errorScope = device.popErrorScope();
  try { body = await pending; } finally { validation = await errorScope; }
  if (validation) throw Error(validation.message);
  assertSource();onStatus({ready:'world-body-query',pipelineMs:performance.now()-start});
  transportSwitch.prepare();
  const proxies = new WeakMap();
  const candidateOwner = owner => {
    if (proxies.has(owner)) return proxies.get(owner);
    const pipelines = {...owner.pipelines,specularBodyQuery:body};
    const proxy = new Proxy(owner,{get(target,key){return key==='pipelines'?pipelines:Reflect.get(target,key,target);}});
    proxies.set(owner,proxy);return proxy;
  };
  const runner = await createFrameSourceVariant({device,context:{pipelines:pipelineMap},sources,
    functionRange:selector.functionRange,onStatus,signal,frameHook:tap,
    transform:(source,range,id)=>id==='specularExpand'?graph.files['specular-expand.wgsl']:source,
    selectDispatchMode:mode=>transportSwitch.setMode(mode),
    invokeFrame(values,mode,delegate){
      return delegate(mode==='candidate'?[values[0],candidateOwner(values[1]),...values.slice(2)]:values);
    }});
  try { assertSource(); } catch(error) { await runner.dispose(); throw error; }
  return Object.freeze({...runner,getStatus:()=>({...runner.getStatus(),transport:transportSwitch.getStatus(),
    scope:'Actual world sources and geometry; exact eight-field same-frame gate before late actor/post. Paired transport scratch is diagnostic memory, not production memory or native parity.'})});
}
