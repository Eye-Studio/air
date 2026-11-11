import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const sha=b=>createHash('sha256').update(b).digest('hex');
/** QA-only true inline/cached pipeline swap. No user browser or RHI default change. */
export function createCameraSolarRhiPair({save,primaryDemand=false,costPolicy=false}){
  assert.equal(typeof primaryDemand,'boolean');
  assert.equal(typeof costPolicy,'boolean');assert.ok(!costPolicy||primaryDemand);
  const modules=new WeakMap(),groups=new WeakMap(),textures=new WeakMap();
  let originalCode,candidateCode,candidate,layout,canonical,device,variant='candidate',hdrTarget,metadataBuffer;
  return {
    install(host){
      const api=host.window.EngineCameraSolarMetadata;assert.equal(typeof api?.consumer,'function');
      if(primaryDemand)assert.equal(api.version,costPolicy?3:2,'Explicit primary-demand/cost-policy contract required');
      else assert.ok(![2,3].includes(api.version),'Explicit primary demand QA flag required');
      host.window.EngineCameraSolarMetadata={...api,consumer(source,selector){
        assert.ok(!originalCode||originalCode===source,'One immutable current direct prepare source');
        originalCode=source;return api.consumer(source,selector);
      }};
    },
    module(module,descriptor){modules.set(module,descriptor.code);},
    pipeline(pipeline,descriptor){
      const code=modules.get(descriptor.compute?.module);
      if(code?.includes('var<uniform> cameraSolarMetadata: vec4f;')){
        assert.ok(!candidate||candidate===pipeline);candidate=pipeline;candidateCode=code;layout=descriptor.layout;
      }
    },
    group(group,descriptor){groups.set(group,descriptor);},
    texture(texture){
      const createView=texture.createView.bind(texture);
      Object.defineProperty(texture,'createView',{value:(...args)=>{const view=createView(...args);textures.set(view,texture);return view;}});
    },
    async prepare(gpu){
      device=gpu;assert.ok(candidate&&originalCode&&candidateCode&&layout);
      await save('camera-solar-canonical-direct.wgsl',originalCode);await save('camera-solar-candidate-direct.wgsl',candidateCode);
      device.pushErrorScope('validation');
      try{
        const module=device.createShaderModule({label:'qa-camera-solar-inline',code:originalCode});
        const info=await module.getCompilationInfo();assert.ok(!info.messages.some(m=>m.type==='error'));
        canonical=await device.createComputePipelineAsync({label:'qa-camera-solar-inline',layout,
          compute:{module,entryPoint:'directMain'}});
      }finally{const error=await device.popErrorScope();assert.equal(error,null,error?.message);}
    },
    selectFrameVariant(value){assert.ok(canonical);assert.ok(['canonical','candidate'].includes(value));variant=value;},
    interceptEncoder(encoder){
      return new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return descriptor=>{
          if((descriptor?.label==='camera-solar-metadata'||primaryDemand&&descriptor?.label==='camera-solar-demand')&&variant==='canonical'){
            // V2 measures the original graph without extra empty GPU passes.
            // Their unwritten pass timestamps are explicitly inadmissible.
            if(primaryDemand)return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};
            // Retain timestamp writes; only suppress the producer's GPU work.
            const empty=target.beginComputePass(descriptor);
            return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){empty.end();}};
          }
          const pass=target.beginComputePass(descriptor);
          let passMetadata,passHdr;
          return new Proxy(pass,{get(p,k){
            if(k==='setPipeline')return value=>p.setPipeline(value===candidate&&variant==='canonical'?canonical:value);
            if(k==='setBindGroup')return(index,value,...args)=>{
              const entries=groups.get(value)?.entries;
              if(descriptor?.label==='pro-atmosphere'&&index===0)
                passMetadata=entries?.find(e=>e.binding===20)?.resource.buffer;
              if(descriptor?.label==='pro-atmosphere'&&index===1){
                const view=entries?.find(e=>e.binding===5)?.resource;
                passHdr=textures.get(view);assert.ok(passHdr,'Actual atmosphere output ownership required');
              }
              p.setBindGroup(index,value,...args);
            };
            if(k==='end')return()=>{
              p.end();
              if(descriptor?.label==='pro-atmosphere'){
                assert.ok(passMetadata&&passHdr,'Actual atmosphere view ownership required');
                metadataBuffer=passMetadata;hdrTarget=passHdr;
              }
            };
            const value=p[k];return typeof value==='function'?value.bind(p):value;
          }});
        };
        const value=target[key];return typeof value==='function'?value.bind(target):value;
      }});
    },
    async capture(name){
      assert.ok(device&&hdrTarget&&metadataBuffer);const width=512,height=320,bytesPerRow=4096;
      assert.equal(hdrTarget.format,'rgba16float');assert.equal(hdrTarget.width,width);assert.equal(hdrTarget.height,height);
      let read,meta;
      try{
        read=device.createBuffer({size:bytesPerRow*height,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
        meta=device.createBuffer({size:16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
        const encoder=device.createCommandEncoder();
        encoder.copyTextureToBuffer({texture:hdrTarget},{buffer:read,bytesPerRow},[width,height]);
        encoder.copyBufferToBuffer(metadataBuffer,0,meta,0,16);device.queue.submit([encoder.finish()]);
        await Promise.all([read.mapAsync(GPUMapMode.READ),meta.mapAsync(GPUMapMode.READ)]);
        const hdr=Buffer.from(read.getMappedRange().slice(0)),values=Buffer.from(meta.getMappedRange().slice(0));
        const f=new Float32Array(values.buffer,values.byteOffset,4);assert.ok(f.every(Number.isFinite));
        assert.ok(variant==='candidate'?(f[3]===1||primaryDemand&&f[3]===2||costPolicy&&f[3]===0):f[3]===0,'Current cached view vs explicit uncached control');
        if(costPolicy&&f[3]===0)assert.deepEqual(Array.from(f),[0,0,0,0],'Disabled cost policy must retain cleared canonical fallback');
        if(f[3]===2)assert.deepEqual(Array.from(f.slice(0,3)),[0,0,0],'Skipped camera query has no stale OD or demand');
        await save(name+'.hdr.bin',hdr);await save(name+'.metadata.bin',values);
        return {name,width,height,bytesPerRow,sha256:sha(hdr),metadataSha256:sha(values),variant,
          ...(primaryDemand?{primaryDemand:true}:{}),...(costPolicy?{costPolicy:'grazing-v3'}:{})};
      }finally{for(const buffer of [read,meta])if(buffer){if(buffer.mapState!=='unmapped')buffer.unmap();buffer.destroy();}}
    },
  };
}
