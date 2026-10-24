const bytesPerPixel={rgba16float:8,rgba32float:16};

/** Manual diagnostics only. Copies complete submitted textures without exposing
 * GPU handles or retaining mapped buffers. No change to ordinary frame targets.
 */
export async function readFrameImage(device,{textures,width,height}={}){
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1
    ||!Array.isArray(textures)||!textures.length||textures.length>6)throw TypeError('frame image extent/textures');
  const keys=new Set(),identities=new Set();let bytes=0;
  const plans=textures.map(({key,texture})=>{
    const bpp=bytesPerPixel[texture?.format];
    if(typeof key!=='string'||keys.has(key)||identities.has(texture)||!bpp||texture.width!==width||texture.height!==height
      ||texture.sampleCount!==1||texture.dimension!=='2d'||texture.depthOrArrayLayers!==1||!(texture.usage&1))throw TypeError('frame image texture ABI');
    keys.add(key);identities.add(texture);
    const row=Math.ceil(width*bpp/256)*256;bytes+=row*height;
    return {key,texture,bpp,row,size:row*height};
  });
  if(bytes>64*1024**2)throw RangeError('frame image readback exceeds 64 MiB budget');
  const buffers=[];let scope=false;
  try{
    device.pushErrorScope('validation');scope=true;
    const encoder=device.createCommandEncoder({label:'manual full frame image snapshot'});
    for(const plan of plans){
      plan.buffer=device.createBuffer({size:plan.size,usage:9});buffers.push(plan.buffer);
      encoder.copyTextureToBuffer({texture:plan.texture},{buffer:plan.buffer,bytesPerRow:plan.row},[width,height]);
    }
    device.queue.submit([encoder.finish()]);
    scope=false;const validation=device.popErrorScope();
    const results=await Promise.allSettled([validation,device.queue.onSubmittedWorkDone()]);
    const failure=results.find(r=>r.status==='rejected');if(failure)throw failure.reason;
    if(results[0].value)throw Error(results[0].value.message);
    const images=[];
    for(const plan of plans){
      await plan.buffer.mapAsync(1);
      try{
        const source=new Uint8Array(plan.buffer.getMappedRange()),data=new Uint8Array(width*height*plan.bpp);
        for(let y=0;y<height;y++)data.set(source.subarray(y*plan.row,y*plan.row+width*plan.bpp),y*width*plan.bpp);
        images.push(Object.freeze({key:plan.key,format:plan.texture.format,data}));
      }finally{plan.buffer.unmap();}
    }
    return Object.freeze({width,height,images:Object.freeze(images)});
  }finally{
    if(scope){try{await device.popErrorScope();}catch{}}
    for(const buffer of buffers)buffer.destroy();
  }
}

export function compareFrameImages(a,b){
  if(a?.width!==b?.width||a?.height!==b?.height||!Array.isArray(a?.images)||!a.images.length
    ||a.images.length!==b?.images?.length)throw Error('frame image comparison dimensions');
  const textures=a.images.map((left,index)=>{
    const right=b.images[index],bpp=bytesPerPixel[left.format];
    if(!bpp||left.key!==right.key||left.format!==right.format||!(left.data instanceof Uint8Array)||!(right.data instanceof Uint8Array)
      ||left.data.length!==a.width*a.height*bpp||left.data.length!==right.data.length)throw Error('frame image comparison ABI');
    let changedPixels=0,changedBytes=0,nonfiniteRadiance=0;const firstPixels=[];
    for(let offset=0;offset<left.data.length;offset+=bpp){
      let changed=false;
      for(let i=0;i<bpp;i++)if(left.data[offset+i]!==right.data[offset+i]){changedBytes++;changed=true;}
      if(changed){changedPixels++;if(firstPixels.length<8){const pixel=offset/bpp;firstPixels.push([pixel%a.width,Math.floor(pixel/a.width)]);}}
    }
    if(left.key.endsWith('Radiance'))for(const image of [left,right]){
      const view=new DataView(image.data.buffer,image.data.byteOffset,image.data.byteLength);
      if(image.format==='rgba32float'){
        for(let i=0;i<image.data.length;i+=4)if(!Number.isFinite(view.getFloat32(i,true)))nonfiniteRadiance++;
      }else for(let i=0;i<image.data.length;i+=2)if((view.getUint16(i,true)&0x7c00)===0x7c00)nonfiniteRadiance++;
    }
    return Object.freeze({key:left.key,format:left.format,changedPixels,changedBytes,nonfiniteRadiance,firstPixels});
  });
  return Object.freeze({exact:textures.every(t=>t.changedPixels===0&&t.nonfiniteRadiance===0),width:a.width,height:a.height,textures});
}

/** Manual cross-build regression fingerprints of the existing complete copies. */
export async function fingerprintFrameImage(frame){
  if(!Number.isSafeInteger(frame?.width)||frame.width<1||!Number.isSafeInteger(frame?.height)||frame.height<1
    ||!Array.isArray(frame.images)||!frame.images.length||frame.images.length>6)throw TypeError('frame fingerprint extent/images');
  const images=[];
  for(const image of frame.images){
    const bpp=bytesPerPixel[image?.format];
    if(!bpp||typeof image.key!=='string'||!(image.data instanceof Uint8Array)
      ||image.data.byteLength!==frame.width*frame.height*bpp)throw TypeError('frame fingerprint ABI');
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',image.data));
    images.push(Object.freeze({key:image.key,format:image.format,bytes:image.data.byteLength,
      sha256:Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')}));
  }
  return Object.freeze({width:frame.width,height:frame.height,images:Object.freeze(images)});
}
