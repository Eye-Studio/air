import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');

/** QA-only all-affected-pipeline swap. No new frame GPU passes/resources. */
export function createSkyCameraZeroRhiPair({save,restore}){
  assert.equal(typeof restore,'function');
  const modules=new WeakMap(),groups=new WeakMap(),textures=new WeakMap(),records=new Map();
  let device,prepared=false,variant='candidate',hdrTarget;
  return {
    module(module,descriptor){modules.set(module,descriptor.code);},
    pipeline(pipeline,descriptor){
      const code=modules.get(descriptor.compute?.module);
      if(!code?.includes('let sunGlareBase ='))return;
      if(records.has(pipeline))return;
      assert.equal(prepared,false,'Affected pipeline appeared after comparison preparation');
      records.set(pipeline,{code,descriptor});
    },
    group(group,descriptor){groups.set(group,descriptor);},
    texture(texture){
      const createView=texture.createView.bind(texture);
      Object.defineProperty(texture,'createView',{value:(...args)=>{const view=createView(...args);textures.set(view,texture);return view;}});
    },
    async prepare(gpu){
      assert.ok(records.size>0);device=gpu;const manifest=[];
      for(const [index,record]of [...records.values()].entries()){
        const canonical=restore(record.code);assert.notEqual(canonical,record.code);assert.ok(!canonical.includes('sunGlareBase'));
        await save('zero-camera-'+index+'-candidate.wgsl',record.code);await save('zero-camera-'+index+'-canonical.wgsl',canonical);
        device.pushErrorScope('validation');
        try{
          const module=device.createShaderModule({label:'qa-zero-camera-control',code:canonical});
          const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum}));
          await save('zero-camera-'+index+'-compilation.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
          record.canonical=await device.createComputePipelineAsync({...record.descriptor,label:'qa-zero-camera-control',
            compute:{...record.descriptor.compute,module}});
        }finally{const error=await device.popErrorScope();assert.equal(error,null,error?.message);}
        manifest.push({index,entryPoint:record.descriptor.compute.entryPoint,candidateSha256:sha(record.code),canonicalSha256:sha(canonical)});
      }
      prepared=true;await save('zero-camera-pipelines.json',manifest);
    },
    selectFrameVariant(value){assert.ok(prepared);assert.ok(['canonical','candidate'].includes(value));variant=value;},
    interceptEncoder(encoder){
      return new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return descriptor=>{
          const pass=target.beginComputePass(descriptor);let passHdr;
          return new Proxy(pass,{get(p,k){
            if(k==='setPipeline')return value=>{
              const record=records.get(value);
              p.setPipeline(variant==='canonical'&&record?record.canonical:value);
            };
            if(k==='setBindGroup')return(index,value,...args)=>{
              if(descriptor?.label==='pro-atmosphere'&&index===1){
                const view=groups.get(value)?.entries.find(e=>e.binding===5)?.resource;
                passHdr=textures.get(view);assert.ok(passHdr,'Actual atmosphere output required');
              }
              p.setBindGroup(index,value,...args);
            };
            if(k==='end')return()=>{p.end();if(descriptor?.label==='pro-atmosphere'){assert.ok(passHdr);hdrTarget=passHdr;}};
            const value=p[k];return typeof value==='function'?value.bind(p):value;
          }});
        };
        const value=target[key];return typeof value==='function'?value.bind(target):value;
      }});
    },
    async capture(name){
      assert.ok(prepared&&hdrTarget);assert.equal(hdrTarget.format,'rgba16float');
      assert.equal(hdrTarget.width,512);assert.equal(hdrTarget.height,320);let read;
      try{
        read=device.createBuffer({size:4096*320,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
        const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:hdrTarget},{buffer:read,bytesPerRow:4096},[512,320]);
        device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
        const hdr=Buffer.from(read.getMappedRange().slice(0));await save(name+'.hdr.bin',hdr);
        return {name,width:512,height:320,bytesPerRow:4096,sha256:sha(hdr),variant,zeroAdmission:true};
      }finally{if(read){if(read.mapState!=='unmapped')read.unmap();read.destroy();}}
    },
  };
}
