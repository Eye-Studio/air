import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

/** QA readback of the actual pro-output group1/binding5 HDR input. No shader,
 * pass or texture is inserted into rendered frames. Caller submits before copy.
 */
export function createOutputHdrCapture({save}){
  const views=new WeakMap(),groups=new WeakMap(),wrapped=new WeakSet();let target=null,busy=false;
  return {
    beginFrame(){assert.equal(busy,false);target=null;},
    texture(texture){
      if(wrapped.has(texture))return;wrapped.add(texture);
      const create=texture.createView.bind(texture);
      Object.defineProperty(texture,'createView',{configurable:true,value:(...args)=>{
        const view=create(...args);views.set(view,{texture,descriptor:{...args[0]}});return view;
      }});
    },
    group(group,descriptor){groups.set(group,descriptor.entries.map(e=>({...e})));},
    interceptEncoder(encoder){return new Proxy(encoder,{get(e,key){
      if(key==='beginComputePass')return (...args)=>{
        const pass=e.beginComputePass(...args),output=args[0]?.label==='pro-output';let selected;
        return new Proxy(pass,{get(p,k){
          if(output&&k==='setBindGroup')return(index,group,...rest)=>{
            const r=p.setBindGroup(index,group,...rest);
            if(index===1)selected=views.get(groups.get(group)?.find(e=>e.binding===5)?.resource);
            return r;
          };
          if(output&&k==='end')return(...rest)=>{
            const r=p.end(...rest);assert.ok(selected,'Actual pro-output HDR input required');target=selected;return r;
          };
          const v=Reflect.get(p,k,p);return typeof v==='function'?v.bind(p):v;
        }});
      };
      const v=Reflect.get(e,key,e);return typeof v==='function'?v.bind(e):v;
    }});},
    async capture(device,name){
      assert.ok(target&&!busy,'Current frame output must be submitted before capture');
      const{texture,descriptor:d}=target;
      assert.equal(texture.format,'rgba16float');
      const width=texture.width,height=texture.height;
      assert.ok([width,height].every(v=>Number.isInteger(v)&&v>0&&v<=4096),'Bounded HDR capture dimensions');
      const bytesPerRow=Math.ceil(width*8/256)*256,size=bytesPerRow*height;
      assert.equal(texture.depthOrArrayLayers??1,1);
      for(const k of ['baseMipLevel','baseArrayLayer'])assert.equal(d[k]??0,0);
      for(const k of ['mipLevelCount','arrayLayerCount'])assert.equal(d[k]??1,1);
      assert.equal(d.dimension??'2d','2d');assert.equal(d.format??'rgba16float','rgba16float');
      busy=true;let buffer;
      try{
        buffer=device.createBuffer({label:'qa-output-hdr-readback',size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
        const e=device.createCommandEncoder();e.copyTextureToBuffer({texture},{buffer,bytesPerRow},[width,height]);
        device.queue.submit([e.finish()]);await buffer.mapAsync(GPUMapMode.READ);
        const bytes=Buffer.from(buffer.getMappedRange().slice(0));assert.equal(bytes.length,size);
        await save(name+'.hdr.bin',bytes);
        return{width,height,bytesPerRow,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
      }finally{
        try{if(buffer&&buffer.mapState!=='unmapped')buffer.unmap();}
        finally{try{buffer?.destroy();}finally{busy=false;}}
      }
    },
  };
}
