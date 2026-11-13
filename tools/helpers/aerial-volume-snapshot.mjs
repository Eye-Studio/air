import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

/** Explicit fenced QA readback. Never submit a failed encoder or use as timing evidence. */
export function createAerialVolumeSnapshot({device,save,GPUBufferUsage:B,GPUTextureUsage:T,GPUMapMode:M,reasonCapture=false}){
  assert.equal(typeof save,'function');
  assert.equal(typeof reasonCapture,'boolean');
  const ownedTextures=new Set();
  const views=new WeakMap(),groups=new WeakMap(),resolveViews=new WeakMap(),buffers=new WeakMap();
  let job=null,closed=false;
  const open=()=>assert.ok(!closed,'Volume snapshot disposed');
  const cleanup=record=>{
    const errors=[];
    for(const row of record.rows){
      try{if(row.buffer.mapState==='mapped')row.buffer.unmap();}catch(e){errors.push(e);}
      try{row.buffer.destroy();}catch(e){errors.push(e);}
    }
    record.rows=[];return errors;
  };
  function createTexture(desc){
    open();const eligible=(desc.usage&T.STORAGE_BINDING)&&['rgba32float','rgba16float','r32uint'].includes(desc.format);
    const raw=device.createTexture(eligible?{...desc,usage:desc.usage|T.COPY_SRC}:desc),s=desc.size;
    const info={texture:raw,label:desc.label,format:desc.format,dimension:desc.dimension??'2d',
      width:Array.isArray(s)?s[0]:s.width,height:Array.isArray(s)?s[1]??1:s.height??1,
      depth:Array.isArray(s)?s[2]??1:s.depthOrArrayLayers??1,samples:desc.sampleCount??1};
    const original=raw.createView.bind(raw);
    Object.defineProperty(raw,'createView',{value:descriptor=>{
      const result=original(descriptor);views.set(result,{...info,view:{...descriptor}});return result;
    }});return raw;
  }
  function createBuffer(desc){
    open();const raw=device.createBuffer((desc.usage&(B.UNIFORM|B.STORAGE))?{...desc,usage:desc.usage|B.COPY_SRC}:desc);
    buffers.set(raw,{size:desc.size,usage:desc.usage});return raw;
  }
  function createBindGroup(desc){
    open();const entries=Array.from(desc.entries),ids=entries.map(e=>e.binding).sort((a,b)=>a-b).join(',');
    const at=b=>entries.find(e=>e.binding===b)?.resource;
    const record={};let actual=desc,reasonTexture;
    if(reasonCapture&&ids==='0,1,2,3,5,9,10'){
      const hit=views.get(at(0));validateTexture(hit,'rgba32float','2d');
      reasonTexture=device.createTexture({label:'aerial-volume-reasons',size:[hit.width,hit.height],format:'rgba16float',
        usage:T.STORAGE_BINDING|T.COPY_SRC});
      try{
        const reasonView=reasonTexture.createView();
        record.reasonOutput={texture:reasonTexture,width:hit.width,height:hit.height,depth:1,format:'rgba16float'};
        actual={...desc,entries:[...entries,{binding:11,resource:reasonView}]};
      }catch(error){reasonTexture.destroy();throw error;}
    }
    let raw;
    try{raw=device.createBindGroup(actual);}catch(error){reasonTexture?.destroy();throw error;}
    if(reasonTexture)ownedTextures.add(reasonTexture);
    if(at(0)?.buffer)record.uniform={...at(0)};
    if(at(17)?.buffer)record.water={...at(17)};
    if(ids==='10,11')record.producer={field:views.get(at(10)),bounds:views.get(at(11))};
    if(ids==='0,1,2,3,5,9,10'){
      const field=at(10);resolveViews.set(field,{hit0:views.get(at(0)),hit2:views.get(at(2))});
    }
    groups.set(raw,record);return raw;
  }
  function adaptResolveLayout(desc){
    open();if(!reasonCapture)return desc;
    const entries=Array.from(desc.entries??[]);
    if(entries.map(e=>e.binding).sort((a,b)=>a-b).join(',')!=='0,1,2,3,5,9,10')return desc;
    for(const e of entries){
      assert.deepEqual(Object.keys(e).sort(),['binding','storageTexture','visibility']);assert.equal(e.visibility,4);
      assert.ok(Object.keys(e.storageTexture).every(k=>['access','format','viewDimension'].includes(k)));
      assert.equal(e.storageTexture.format,[0,10].includes(e.binding)?'rgba32float':'rgba16float');
      assert.equal(e.storageTexture.access,e.binding===5?'write-only':'read-only');
      assert.equal(e.storageTexture.viewDimension??'2d',e.binding===10?'3d':'2d');
    }
    return {...desc,entries:[...entries.map(e=>({...e,storageTexture:{...e.storageTexture}})),
      {binding:11,visibility:4,storageTexture:{format:'rgba16float',access:'write-only',viewDimension:'2d'}}]};
  }
  function validateTexture(record,format,dimension){
    assert.ok(record,'Unrecognized texture view');assert.equal(record.format,format);assert.equal(record.dimension,dimension);
    assert.equal(record.samples,1);
    for(const n of [record.width,record.height,record.depth])assert.ok(Number.isSafeInteger(n)&&n>0&&n<=8192);
    assert.equal(record.view.baseMipLevel??0,0);assert.equal(record.view.baseArrayLayer??0,0);
    assert.ok(record.view.mipLevelCount===undefined||record.view.mipLevelCount===1);
    assert.ok(record.view.arrayLayerCount===undefined||record.view.arrayLayerCount===1);
    assert.equal(record.view.format??format,format);assert.equal(record.view.dimension??dimension,dimension);
    assert.equal(record.view.aspect??'all','all');
    if(dimension==='2d')assert.equal(record.depth,1);else assert.ok(record.depth<=2048);
  }
  function capture(encoder,scene,producer){
    assert.ok(scene?.uniform&&producer?.producer,'Recognized scene/producer groups required');
    const {field,bounds}=producer.producer;
    // Match the view object, not just dimensions, to its actual resolve inputs.
    const resolve=producer.resolve;
    assert.ok(resolve?.hit0&&resolve.hit2,'Matching resolve group required');
    const {hit0,hit2}=resolve;
    validateTexture(hit0,'rgba32float','2d');validateTexture(hit2,'rgba16float','2d');
    validateTexture(field,'rgba32float','3d');validateTexture(bounds,'r32uint','2d');
    assert.equal(field.label,'aerial-volume-transfer');assert.equal(bounds.label,'aerial-volume-demand-bounds');
    assert.equal(hit0.width,hit2.width);assert.equal(hit0.height,hit2.height);
    assert.equal(field.width,2*bounds.width);assert.equal(field.height,bounds.height);
    const resource=scene.uniform,bufferInfo=buffers.get(resource.buffer),offset=resource.offset??0;
    assert.ok(bufferInfo&&(bufferInfo.usage&B.UNIFORM),'Observed uniform buffer required');
    assert.ok(Number.isSafeInteger(offset)&&offset>=0&&offset%4===0);
    const extent=resource.size??bufferInfo.size-offset;
    assert.ok(Number.isSafeInteger(extent)&&extent>=496&&offset+extent<=bufferInfo.size);
    let water;
    if(scene.water){
      const r=scene.water,info=buffers.get(r.buffer),start=r.offset??0,length=r.size??(info?.size-start);
      assert.ok(info&&(info.usage&B.STORAGE),'Observed water storage buffer required');
      assert.ok(Number.isSafeInteger(start)&&start>=0&&start%4===0&&Number.isSafeInteger(length)
        &&length>=16&&start+length<=info.size,'Water header binding extent');
      water={buffer:r.buffer,offset:start};
    }
    const metadata={name:job.name,width:hit0.width,height:hit0.height,fieldWidth:field.width,fieldHeight:field.height,
      fieldDepth:field.depth,boundsWidth:bounds.width,boundsHeight:bounds.height,uniformOffset:offset,uniformBytes:496,
      bytesPerRow:{},rowsPerImage:{},resources:{},sha256:{},scope:'Post-producer pre-resolve diagnostic snapshot; no timing or GPU proof'};
    metadata.waterHeaderCaptured=Boolean(water);
    if(water){metadata.waterOffset=water.offset;metadata.waterBytes=16;}
    job.metadata=metadata;
    const allocate=(name,size)=>{
      const buffer=device.createBuffer({size,usage:B.COPY_DST|B.MAP_READ});job.rows.push({name,buffer,size});return buffer;
    };
    for(const [name,r,stride]of [['hit0',hit0,16],['hit2',hit2,8],['field',field,16],['bounds',bounds,4]]){
      const bytesPerRow=Math.ceil(r.width*stride/256)*256,size=bytesPerRow*r.height*r.depth;
      assert.ok(Number.isSafeInteger(size)&&size<=256*1024**2,'Snapshot readback budget exceeded');
      metadata.bytesPerRow[name]=bytesPerRow;metadata.rowsPerImage[name]=r.height;
      metadata.resources[name]={width:r.width,height:r.height,depth:r.depth,format:r.format,
        bytesPerRow,rowsPerImage:r.height,byteLength:size};
      encoder.copyTextureToBuffer({texture:r.texture},{buffer:allocate(name,size),bytesPerRow,rowsPerImage:r.height},[r.width,r.height,r.depth]);
    }
    encoder.copyBufferToBuffer(resource.buffer,offset,allocate('uniform',496),0,496);
    metadata.resources.uniform={byteLength:496};
    if(water){encoder.copyBufferToBuffer(water.buffer,water.offset,allocate('water',16),0,16);metadata.resources.water={byteLength:16};}
  }
  function createCommandEncoder(desc){
    open();const raw=device.createCommandEncoder(desc);
    return new Proxy(raw,{get(target,key){
      if(key==='beginComputePass')return descriptor=>{
        const pass=target.beginComputePass(descriptor);let scene,producer,fieldView;
        return new Proxy(pass,{get(p,k){
          if(k==='setBindGroup')return (...args)=>{
            const result=p.setBindGroup(...args);
            if(args[0]===0){scene=groups.get(args[1]);
              if(job&&(args[2]?.length??args[3]??0)>0)scene={};}
            if(args[0]===1){producer=groups.get(args[1]);fieldView=producer?.fieldView;}
            return result;
          };
          if(k==='end')return ()=>{
            const result=p.end();
            if(job&&descriptor?.label==='aerial-volume-produce'){
              try{assert.equal(job.captured,false,'Duplicate volume producer');job.captured=true;job.fieldView=fieldView;
                capture(target,scene,producer?{...producer,resolve:resolveViews.get(fieldView)}:null);
              }catch(error){job.error=error;throw error;}
            }else if(job&&reasonCapture&&descriptor?.label==='aerial-volume-resolve'){
              try{
                assert.ok(job.captured&&job.metadata&&!job.error,'Producer snapshot required before reasons');
                assert.ok(!job.reasonCaptured,'Duplicate reason resolve');
                const r=producer?.reasonOutput;assert.ok(r,'Recognized reason resolve group required');
                assert.equal(r.width,job.metadata.width);assert.equal(r.height,job.metadata.height);
                assert.equal(fieldView,job.fieldView,'Resolve field must match captured producer');
                const bytesPerRow=Math.ceil(r.width*8/256)*256,size=bytesPerRow*r.height;
                const buffer=device.createBuffer({size,usage:B.COPY_DST|B.MAP_READ});job.rows.push({name:'reasons',buffer,size});
                target.copyTextureToBuffer({texture:r.texture},{buffer,bytesPerRow,rowsPerImage:r.height},[r.width,r.height,1]);
                job.metadata.resources.reasons={width:r.width,height:r.height,depth:1,format:r.format,bytesPerRow,rowsPerImage:r.height,byteLength:size};
                job.reasonCaptured=true;
              }catch(error){job.error=error;throw error;}
            }return result;
          };
          const value=Reflect.get(p,k,p);return typeof value==='function'?value.bind(p):value;
        }});
      };
      const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    }});
  }
  // Retain the original view identity for resolve/producer matching.
  const bindGroup=createBindGroup;
  function observedGroup(desc){const raw=bindGroup(desc),record=groups.get(raw);if(record.producer||record.reasonOutput)record.fieldView=Array.from(desc.entries).find(e=>e.binding===10).resource;return raw;}
  return Object.freeze({createTexture,createBuffer,createBindGroup:observedGroup,createCommandEncoder,adaptResolveLayout,
    arm(name){open();assert.ok(!job,'Snapshot already armed');assert.match(name,/^[a-z0-9-]{1,100}$/);job={name,rows:[],captured:false};},
    async afterSubmit(){
      open();assert.ok(job&&!job.reading,'No available armed snapshot');const record=job;record.reading=true;let failure,result;
      try{
        if(record.error)throw record.error;assert.ok(record.captured,'Missing volume producer');
        if(reasonCapture)assert.ok(record.reasonCaptured,'Missing reason resolve');
        const detached=[];
        for(const row of record.rows){await row.buffer.mapAsync(M.READ);detached.push(Buffer.from(new Uint8Array(row.buffer.getMappedRange()).slice()));row.buffer.unmap();}
        for(const [i,row]of record.rows.entries()){
          record.metadata.sha256[row.name]=createHash('sha256').update(detached[i]).digest('hex');
          await save(`volume-snapshot-${record.name}-${row.name}.bin`,detached[i]);
        }
        await save(`volume-snapshot-${record.name}.json`,structuredClone(record.metadata));result=structuredClone(record.metadata);
      }catch(error){failure={error};}
      const errors=cleanup(record);job=null;
      if(failure&&errors.length)throw new AggregateError([failure.error,...errors],'Snapshot/cleanup failed',{cause:failure.error});
      if(failure)throw failure.error;if(errors.length)throw new AggregateError(errors,'Snapshot cleanup failed');return result;
    },
    dispose(){if(closed)return;assert.ok(!job?.reading,'Await snapshot readback');closed=true;const errors=job?cleanup(job):[];job=null;
      for(const texture of ownedTextures)try{texture.destroy();}catch(error){errors.push(error);}ownedTextures.clear();
      if(errors.length)throw new AggregateError(errors,'Snapshot cleanup failed');},
  });
}
