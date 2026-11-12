import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

/** Explicit QA snapshot immediately after the aerial producer. No timings. */
export function createAerialEligibilityCapture({device,save,GPUBufferUsage:B,GPUTextureUsage:T,GPUMapMode:M}){
  assert.equal(typeof save,'function');
  const views=new WeakMap(),groups=new WeakMap();let armed=null,closed=false;
  const open=()=>assert.ok(!closed,'Eligibility capture disposed');
  const release=job=>{
    const failures=[];
    for(const row of job.rows){
      try{if(row.buffer.mapState==='mapped')row.buffer.unmap();}catch(e){failures.push(e);}
      try{row.buffer.destroy();}catch(e){failures.push(e);}
    }
    job.rows=[];return failures;
  };
  function texture(desc){
    open();
    const eligible=(desc.usage&T.STORAGE_BINDING)&&['rgba32float','rgba16float'].includes(desc.format);
    const raw=device.createTexture(eligible?{...desc,usage:desc.usage|T.COPY_SRC}:desc);
    const size=desc.size;
    const info={texture:raw,format:desc.format,label:desc.label,
      width:Array.isArray(size)?size[0]:size.width,height:Array.isArray(size)?size[1]??1:size.height??1,
      depth:Array.isArray(size)?size[2]??1:size.depthOrArrayLayers??1,dimension:desc.dimension??'2d',
      samples:desc.sampleCount??1};
    // Preserve native GPUTexture identity for queue writes and encoder copies.
    const createView=raw.createView.bind(raw);
    Object.defineProperty(raw,'createView',{value:descriptor=>{
      const result=createView(descriptor);views.set(result,{...info,view:descriptor??{}});return result;
    }});
    return raw;
  }
  function group(desc){
    open();const raw=device.createBindGroup(desc),entries=desc.entries;
    if(entries.length===3&&[0,2,10].every(b=>entries.some(e=>e.binding===b))){
      const records=[0,2,10].map(b=>views.get(entries.find(e=>e.binding===b).resource));
      groups.set(raw,records);
    }
    return raw;
  }
  function copy(encoder,records){
    assert.ok(records&&records.every(Boolean),'Recognized producer group required');
    const [hit0,hit2,field]=records;
    for(const [i,r]of records.entries()){
      assert.equal(r.format,i===1?'rgba16float':'rgba32float');
      assert.ok(Number.isSafeInteger(r.width)&&r.width>0&&r.width<=8192&&Number.isSafeInteger(r.height)&&r.height>0&&r.height<=8192);
      assert.equal(r.depth,1);assert.equal(r.dimension,'2d');assert.equal(r.samples,1);
      assert.equal(r.view.baseMipLevel??0,0);assert.equal(r.view.baseArrayLayer??0,0);
      assert.ok(r.view.format===undefined||r.view.format===r.format);
      assert.ok(r.view.dimension===undefined||r.view.dimension==='2d');
      assert.ok(r.view.mipLevelCount===undefined||r.view.mipLevelCount===1);
      assert.ok(r.view.arrayLayerCount===undefined||r.view.arrayLayerCount===1);
      assert.ok(r.view.aspect===undefined||r.view.aspect==='all');
    }
    assert.equal(hit0.width,hit2.width);assert.equal(hit0.height,hit2.height);
    assert.equal(field.label,'aerial-field-transfer');
    assert.equal(field.width,2*Math.ceil(hit0.width/2));assert.equal(field.height,Math.ceil(hit0.height/2));
    armed.metadata={name:armed.name,width:hit0.width,height:hit0.height,fieldWidth:field.width,fieldHeight:field.height,bytesPerRow:{}};
    for(const [i,name]of ['hit0','hit2','field'].entries()){
      const r=records[i],bytesPerRow=Math.ceil(r.width*(i===1?8:16)/256)*256;
      const buffer=device.createBuffer({size:bytesPerRow*r.height,usage:B.COPY_DST|B.MAP_READ});
      armed.rows.push({name,buffer,size:bytesPerRow*r.height});armed.metadata.bytesPerRow[name]=bytesPerRow;
      encoder.copyTextureToBuffer({texture:r.texture},{buffer,bytesPerRow,rowsPerImage:r.height},[r.width,r.height,1]);
    }
  }
  function encoder(desc){
    open();const raw=device.createCommandEncoder(desc);
    return new Proxy(raw,{get(target,key){
      if(key==='beginComputePass')return descriptor=>{
        const pass=target.beginComputePass(descriptor);let selected;
        return new Proxy(pass,{get(p,k){
          if(k==='setBindGroup')return (...args)=>{const result=p.setBindGroup(...args);if(args[0]===1)selected=groups.get(args[1]);return result;};
          if(k==='end')return ()=>{
            const result=p.end();
            if(armed&&descriptor?.label==='aerial-field-produce'){
              try{assert.equal(armed.captured,false,'Duplicate producer for arm');armed.captured=true;copy(target,selected);}
              catch(error){armed.error=error;throw error;}
            }
            return result;
          };
          const v=Reflect.get(p,k,p);return typeof v==='function'?v.bind(p):v;
        }});
      };
      const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
    }});
  }
  return Object.freeze({createTexture:texture,createBindGroup:group,createCommandEncoder:encoder,
    arm(name){open();assert.ok(!armed,'Capture already armed');assert.match(name,/^[a-z0-9-]{1,100}$/);armed={name,rows:[],captured:false};},
    async afterSubmit(){
      open();assert.ok(armed,'No armed capture');const job=armed;assert.ok(!job.reading,'Readback already started');job.reading=true;
      let failure,result;
      try{
        if(job.error)throw job.error;assert.ok(job.captured,'Missing producer');
        const bytes=[];
        for(const row of job.rows){await row.buffer.mapAsync(M.READ);const data=Buffer.from(new Uint8Array(row.buffer.getMappedRange()).slice());row.buffer.unmap();bytes.push(data);}
        job.metadata.sha256={};
        for(const [i,row]of job.rows.entries()){
          job.metadata.sha256[row.name]=createHash('sha256').update(bytes[i]).digest('hex');
          await save(`eligibility-${job.name}-${row.name}.bin`,bytes[i]);
        }
        await save(`eligibility-${job.name}.json`,structuredClone(job.metadata));result=structuredClone(job.metadata);
      }catch(error){failure={error};}
      const errors=release(job);armed=null;
      if(failure&&errors.length)throw new AggregateError([failure.error,...errors],'Capture and cleanup failed',{cause:failure.error});
      if(failure)throw failure.error;if(errors.length)throw new AggregateError(errors,'Capture cleanup failed');return result;
    },
    dispose(){if(closed)return;assert.ok(!armed?.reading,'Await readback before disposal');closed=true;const errors=armed?release(armed):[];armed=null;if(errors.length)throw new AggregateError(errors,'Capture cleanup failed');},
  });
}
