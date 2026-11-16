import assert from 'node:assert/strict';

// QA observer only. Seed textures remain borrowed from the raster seed owner.
export function createConformingSeedTextureCapture({width=512,height=320}={}){
  assert.ok(Number.isInteger(width)&&width>0&&width<=4096&&Number.isInteger(height)&&height>0&&height<=4096,'Invalid capture extent');
  const catalog=[['hit','rgba32float',16],['albedo','rgba16float',8],['material','rgba16float',8]];
  const layout=catalog.map(([name,format,bpp])=>Object.freeze({name,format,bytesPerRow:Math.ceil(width*bpp/256)*256,width,height}));
  assert.ok(layout.reduce((n,x)=>n+x.bytesPerRow*height,0)<=64*1024*1024,'Capture byte cap');
  const textures=new Map();let device=null,pending=null,closed=false,closing=null,used=false;
  return Object.freeze({
    wrap(raw){
      assert.ok(!closed&&!device&&raw?.createTexture,'Capture wrap lifecycle');device=raw;
      const methods=new Map();
      return new Proxy(raw,{get(target,key){
        if(key==='createTexture')return descriptor=>{
          const spec=layout.find(x=>descriptor.label==='raster-seed-0-'+x.name);
          if(!spec)return target.createTexture(descriptor);
          assert.ok(!closed&&!textures.has(spec.name),'Duplicate or closed seed texture');
          const size=descriptor.size;
          const actual=Array.isArray(size)?[size[0],size[1]??1,size[2]??1]:[size?.width,size?.height??1,size?.depthOrArrayLayers??1];
          assert.deepEqual(actual,[width,height,1],'Seed texture extent');
          assert.equal(descriptor.format,spec.format,'Seed texture format');
          assert.equal(descriptor.usage,20,'Seed texture usage');
          assert.equal(descriptor.mipLevelCount??1,1);assert.equal(descriptor.sampleCount??1,1);
          assert.equal(descriptor.dimension??'2d','2d');
          const texture=target.createTexture({...descriptor,usage:descriptor.usage|1});textures.set(spec.name,texture);return texture;
        };
        const value=target[key];if(typeof value!=='function')return value;
        if(!methods.has(key))methods.set(key,value.bind(target));return methods.get(key);
      }});
    },
    capture(){
      assert.ok(!closed&&device&&!used,'Capture lifecycle');
      assert.equal(textures.size,3,'All three seed textures required');used=true;
      pending=(async()=>{
        const reads=[];let failure,result,submitted=false;
        try{
          const encoder=device.createCommandEncoder({label:'conforming-seed-texture-readback'});
          for(const spec of layout){
            const buffer=device.createBuffer({label:'conforming-seed-read-'+spec.name,size:spec.bytesPerRow*height,usage:9});
            reads.push({spec,buffer});
            encoder.copyTextureToBuffer({texture:textures.get(spec.name)},{buffer,bytesPerRow:spec.bytesPerRow},[width,height,1]);
          }
          device.queue.submit([encoder.finish()]);submitted=true;
          const maps=await Promise.allSettled(reads.map(({buffer})=>Promise.resolve().then(()=>buffer.mapAsync(1))));
          const rejected=maps.find(x=>x.status==='rejected');if(rejected)throw rejected.reason;
          result=Object.freeze(reads.map(({spec,buffer})=>Object.freeze({...spec,raw:Buffer.from(new Uint8Array(buffer.getMappedRange()))})));
        }catch(error){failure=error;}
        const cleanup=[];
        if(submitted)try{await device.queue.onSubmittedWorkDone();}catch(error){cleanup.push(error);}
        for(const {buffer}of reads){try{buffer.unmap();}catch(error){cleanup.push(error);}try{buffer.destroy();}catch(error){cleanup.push(error);}}
        if(failure||cleanup.length)throw failure&&cleanup.length?new AggregateError([failure,...cleanup],'Seed readback and cleanup failed'):failure??new AggregateError(cleanup,'Seed readback cleanup failed');
        return result;
      })();return pending;
    },
    close(){
      if(closing)return closing;closed=true;
      // A rejected readback is reported by capture(), not masked by close().
      closing=(async()=>{if(pending)await pending.catch(()=>{});textures.clear();})();return closing;
    }
  });
}
