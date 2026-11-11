import assert from 'node:assert/strict';
import {createReliefPrimaryTailModules,RELIEF_PRIMARY_TAIL_ABI} from '../../shaders/webgpu/relief-primary-tail.mjs';
import {decodeReliefTailTimestamps} from '../relief-primary-tail-timings-evidence.mjs';

export function encodeReliefPrimaryTail(encoder,stages,groups,dispatch,timing){
  if(timing){
    const run=(kind,index,work)=>{
      const pass=encoder.beginComputePass({label:'qa-primary-tail-'+kind,timestampWrites:{querySet:timing.querySet,
        beginningOfPassWriteIndex:index,endOfPassWriteIndex:index+1}});
      pass.setPipeline(stages[kind].pipeline);groups[kind].forEach((g,i)=>pass.setBindGroup(i,g));work(pass);pass.end();
    };
    run('prepare',0,p=>p.dispatchWorkgroups(1));
    run('advance',2,p=>{for(let i=0;i<31;i++)p.dispatchWorkgroupsIndirect(dispatch,0);});
    run('finish',4,p=>p.dispatchWorkgroupsIndirect(dispatch,0));
    encoder.resolveQuerySet(timing.querySet,0,6,timing.resolve,0);
    encoder.copyBufferToBuffer(timing.resolve,0,timing.read,0,48);return;
  }
  const pass=encoder.beginComputePass({label:'qa-primary-relief-tail'});
  const set=kind=>{pass.setPipeline(stages[kind].pipeline);groups[kind].forEach((g,i)=>pass.setBindGroup(i,g));};
  // Seed is the only writer of count. Advance changes status/pending, never the
  // queue length, so these indirect arguments remain valid for every tail stage.
  set('prepare');pass.dispatchWorkgroups(1);
  set('advance');for(let i=0;i<31;i++)pass.dispatchWorkgroupsIndirect(dispatch,0);
  set('finish');pass.dispatchWorkgroupsIndirect(dispatch,0);pass.end();
}

// QA only: insert shared stages into the REAL RHI's primary command stream.
// No CPU readback or waiting occurs between primary and dependent lighting.
export function createReliefPrimaryTailRhiHook({device,selector,contracts,save,width=512,height=320,reference=false,timings=false}){
  const U=GPUBufferUsage,capacity=width*height;
  const queue=device.createBuffer({label:'qa-primary-tail-queue',size:16+capacity*112,usage:U.STORAGE|U.COPY_DST|U.COPY_SRC});
  const dispatch=device.createBuffer({label:'qa-primary-tail-indirect',size:16,usage:U.STORAGE|U.INDIRECT|U.COPY_SRC});
  const params=device.createBuffer({label:'qa-primary-tail-view',size:16,usage:U.UNIFORM|U.COPY_DST});
  let timing;
  if(timings){
    assert.ok(device.features.has('timestamp-query'),'Existing device must enable timestamp-query');
    timing={querySet:device.createQuerySet({type:'timestamp',count:6}),
      resolve:device.createBuffer({size:48,usage:U.QUERY_RESOLVE|U.COPY_SRC}),
      read:device.createBuffer({size:48,usage:U.COPY_DST|U.MAP_READ})};
  }
  device.queue.writeBuffer(params,0,new Uint32Array([1,0,width,height]));
  const resources=new Map([[0,{buffer:queue}],[1,{buffer:dispatch}],[2,{buffer:params}]]);
  const modules=new WeakMap(),groups=new WeakMap(),pipelines=new WeakMap(),boundCaches=new WeakMap();
  const stats={encoded:0,referenceFrames:0,banks:0,buffers:timings?5:3,bindGroups:0,capacity,abi:RELIEF_PRIMARY_TAIL_ABI};let referenceMode=false;
  const createModule=desc=>{
    if(!/\bfn traceMain\(/.test(desc.code))return device.createShaderModule(desc);
    const c=contracts(),programs=createReliefPrimaryTailModules(desc.code,selector(),[{entries:c.sceneLayout},{entries:c.layouts.primary},{entries:[]}]);
    const marker=device.createShaderModule({code:programs.seed.code});modules.set(marker,{programs,source:desc.code});return marker;
  };
  async function createPipeline(desc){
    const item=modules.get(desc.compute.module);if(!item)return device.createComputePipelineAsync(desc);
    const {programs,source}=item,bank=++stats.banks,prefix=bank===1?'tail-':`tail-bank-${bank}-`;
    const stages={};
    for(const [kind,p]of Object.entries(programs)){
      await save(prefix+kind+'.wgsl',p.code);await save(prefix+kind+'-layouts.json',p.bindGroups);
      const layouts=p.bindGroups.map(d=>device.createBindGroupLayout(d));
      const module=device.createShaderModule({code:p.code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({label:'primary-tail-'+kind,layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:p.entryPoint}});
      stages[kind]={...p,layouts,pipeline};
    }
    if(reference){
      const root=selector().functionRange(source,'intersectGlobalReliefDistance');
      assert.equal(root.text.split('  let stepLimit = 1024;').length,2);
      const code=source.slice(0,root.start)+root.text.replace('  let stepLimit = 1024;','  let stepLimit = 32768;')+source.slice(root.end);
      await save(prefix+'reference.wgsl',code);const module=device.createShaderModule({code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({...desc,compute:{...desc.compute,module}});
      Object.defineProperty(stages,'reference',{value:pipeline});
    }
    pipelines.set(stages.seed.pipeline,stages);return stages.seed.pipeline;
  }
  function bindings(stages,scene,primary){
    let banks=boundCaches.get(stages);if(!banks){banks=new WeakMap();boundCaches.set(stages,banks);}
    let cache=banks.get(scene);if(!cache){cache=new WeakMap();banks.set(scene,cache);}
    if(cache.has(primary))return cache.get(primary);
    const source=[groups.get(scene),groups.get(primary),[]];assert.ok(source[0]&&source[1]);
    const result=Object.fromEntries(Object.entries(stages).map(([kind,p])=>[kind,p.bindGroups.map((d,g)=>{
      const entries=d.entries.map(e=>{
        const resource=g===3?resources.get(e.binding):source[g]?.find(v=>v.binding===e.binding)?.resource;
        assert.ok(resource,`Actual RHI resource ${g}:${e.binding}`);return{binding:e.binding,resource};
      });stats.bindGroups++;return device.createBindGroup({layout:p.layouts[g],entries});
    })]));cache.set(primary,result);return result;
  }
  const set=(pass,stage,bgs)=>{pass.setPipeline(stage.pipeline);bgs.forEach((g,i)=>pass.setBindGroup(i,g));};
  function encoder(desc){
    const raw=device.createCommandEncoder(desc);
    return new Proxy(raw,{get(e,k){
      if(k==='beginComputePass')return d=>{
        if(d?.label==='pro-trace')e.clearBuffer(queue,0,16);
        const pass=e.beginComputePass(d);if(d?.label!=='pro-trace')return pass;
        let pipeline,stages,bgs,useReference=false;const received=[];
        return new Proxy(pass,{get(p,key){
          if(key==='setPipeline')return value=>{pipeline=value;stages=pipelines.get(value);useReference=!!stages&&referenceMode;if(useReference)p.setPipeline(stages.reference);else if(!stages)p.setPipeline(value);};
          if(key==='setBindGroup')return (index,value,...args)=>{received[index]=value;if(!stages||useReference)p.setBindGroup(index,value,...args);};
          if(key==='dispatchWorkgroups')return (...args)=>{
            if(!stages||useReference)return p.dispatchWorkgroups(...args);
            assert.ok(pipeline&&received[0]&&received[1]);bgs=bindings(stages,received[0],received[1]);set(p,stages.seed,bgs.seed);p.dispatchWorkgroups(...args);
          };
          if(key==='end')return ()=>{
            p.end();if(!stages)return;if(useReference){stats.referenceFrames++;return;}
            assert.ok(bgs,'Primary dispatch required');
            encodeReliefPrimaryTail(e,stages,bgs,dispatch,timing);stats.encoded++;
          };
          const value=p[key];return typeof value==='function'?value.bind(p):value;
        }});
      };
      const v=e[k];return typeof v==='function'?v.bind(e):v;
    }});
  }
  return{stats,setReference(enabled){assert.equal(typeof enabled,'boolean');assert.ok(!enabled||reference);referenceMode=enabled;},intercept(key){
    if(key==='createShaderModule')return createModule;
    if(key==='createComputePipelineAsync')return createPipeline;
    if(key==='createBindGroup')return desc=>{const group=device.createBindGroup(desc);groups.set(group,desc.entries);return group;};
    if(key==='createCommandEncoder')return encoder;
  },async readTimings(){
    assert.ok(timing&&!referenceMode,'Diagnostic candidate timings required');
    await timing.read.mapAsync(GPUMapMode.READ);
    try{const bytes=Buffer.from(timing.read.getMappedRange().slice(0));
      await save('tail-timestamps-'+stats.encoded+'.bin',bytes);return decodeReliefTailTimestamps(bytes);
    }finally{timing.read.unmap();}
  },async readHeader(){
    const read=device.createBuffer({size:16,usage:U.MAP_READ|U.COPY_DST});
    try{const e=device.createCommandEncoder();e.copyBufferToBuffer(queue,0,read,0,16);device.queue.submit([e.finish()]);await read.mapAsync(GPUMapMode.READ);
      const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();return{count:bytes.readUInt32LE(0),overflow:bytes.readUInt32LE(4),pending:bytes.readUInt32LE(8),invalid:bytes.readUInt32LE(12)};
    }finally{read.destroy();}
  },dispose(){queue.destroy();dispatch.destroy();params.destroy();timing?.querySet.destroy();timing?.resolve.destroy();timing?.read.destroy();}};
}
