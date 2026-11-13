import {createAerialVolumeLayout} from '../engine/render/aerial-volume-layout.mjs';

/** OFF owner. Host fences before resize/dispose and discards failed encoders.
 * Eyes reuse the local resources sequentially; all incoming views are borrowed. */
export function createAerialVolumeDemandOwner({device,maxBytes}={}){
  const limits=device?.limits;
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1
    ||![limits?.maxTextureDimension3D,limits?.maxTextureDimension2D].every(n=>Number.isSafeInteger(n)&&n>0))
    throw RangeError('Explicit byte budget and 2D/3D device limits required');
  let volume=null,bounds=null,volumeView=null,boundsView=null,key=null,identity=null,disposed=false;
  let demandGroup=null,producerGroup=null;
  const resolves=new Map();
  function clear(){
    const owned=[bounds,volume];volume=bounds=volumeView=boundsView=key=identity=demandGroup=producerGroup=null;resolves.clear();
    const errors=[];for(const texture of owned)try{texture?.destroy();}catch(error){errors.push(error);}
    if(errors.length)throw new AggregateError(errors,'Demand volume cleanup failed');
  }
  function encode({encoder,runtime,sceneBindGroup,views,input,targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX=0}={}){
    if(disposed)throw Error('Demand volume owner disposed');
    if(![targetWidth,targetHeight,viewWidth,viewHeight].every(n=>Number.isSafeInteger(n)&&n>0&&n<=2**24)
      ||!Number.isSafeInteger(viewOffsetX)||viewOffsetX<0||viewOffsetX+viewWidth>targetWidth||viewHeight>targetHeight)
      throw RangeError('Invalid demand volume rectangle');
    if(typeof encoder?.beginComputePass!=='function'||!sceneBindGroup
      ||!['demand','demandLayout','producer','producerLayout','resolve','resolveLayout'].every(k=>runtime?.[k])
      ||!runtime.volumeConfig||!Object.isFrozen(runtime.volumeConfig))throw TypeError('Complete immutable demand runtime required');
    const source={litColor:'litColorView',fxScratch:'fxScratchView',fxTemp:'fxTempView'}[input];
    const keys=['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','fxColorView'];
    if(!source||!views?.[source]||keys.some(k=>!views[k]))throw TypeError('Demand volume views incomplete');
    if(views[source]===views.fxColorView)throw Error('Demand volume input/output alias');
    const c=runtime.volumeConfig;
    const layout=createAerialVolumeLayout({width:viewWidth,height:viewHeight,tilePixels:c.tilePixels,depthSegments:c.depthSegments,
      farDistance:c.farDistance,depthScale:c.depthScale,maxTextureDimension3D:limits.maxTextureDimension3D,maxBytes});
    const totalBytes=layout.bytes+layout.columns*layout.rows*4;
    if(!Number.isSafeInteger(totalBytes)||totalBytes>maxBytes||layout.columns>limits.maxTextureDimension2D||layout.rows>limits.maxTextureDimension2D)
      throw RangeError('Demand volume exceeds combined resource budget');
    const dx=Math.ceil(layout.columns/8),dy=Math.ceil(layout.rows/8),rx=Math.ceil(viewWidth/8),ry=Math.ceil(viewHeight/8);
    const dispatchLimit=limits.maxComputeWorkgroupsPerDimension??65535;
    if(!Number.isSafeInteger(dispatchLimit)||dispatchLimit<1||[dx,dy,layout.slices,rx,ry].some(n=>n>dispatchLimit))
      throw RangeError('Demand volume dispatch exceeds device limit');
    const nextKey=JSON.stringify([layout.textureWidth,layout.rows,layout.slices]);
    const nextIdentity=[runtime.demandLayout,runtime.producerLayout,runtime.resolveLayout,...keys.map(k=>views[k])];
    try{
      if(!volume||!bounds||key!==nextKey){
        clear();
        volume=device.createTexture({label:'aerial-volume-transfer',dimension:'3d',format:'rgba32float',
          size:[layout.textureWidth,layout.rows,layout.slices],usage:GPUTextureUsage.STORAGE_BINDING});
        volumeView=volume.createView({dimension:'3d'});
        bounds=device.createTexture({label:'aerial-volume-demand-bounds',dimension:'2d',format:'r32uint',
          size:[layout.columns,layout.rows],usage:GPUTextureUsage.STORAGE_BINDING});
        boundsView=bounds.createView({dimension:'2d'});key=nextKey;
      }
      if(!identity||identity.some((v,i)=>v!==nextIdentity[i])){demandGroup=producerGroup=null;resolves.clear();identity=nextIdentity;}
      demandGroup ||= device.createBindGroup({layout:runtime.demandLayout,entries:[
        {binding:0,resource:views.gbufHit0View},{binding:11,resource:boundsView}]});
      producerGroup ||= device.createBindGroup({layout:runtime.producerLayout,entries:[
        {binding:10,resource:volumeView},{binding:11,resource:boundsView}]});
      let row=resolves.get(input);
      if(!row||row.source!==views[source]){
        row={source:views[source],group:device.createBindGroup({layout:runtime.resolveLayout,entries:[
          ...[0,1,2,3].map(binding=>({binding,resource:views[`gbufHit${binding}View`]})),
          {binding:5,resource:views.fxColorView},{binding:9,resource:views[source]},{binding:10,resource:volumeView}]})};
        resolves.set(input,row);
      }
      const dispatch=(label,pipeline,group,x,y,z)=>{
        const pass=encoder.beginComputePass({label});
        try{pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);pass.dispatchWorkgroups(x,y,z);}
        finally{pass.end();}
      };
      dispatch('aerial-volume-demand',runtime.demand,demandGroup,dx,dy,1);
      dispatch('aerial-volume-produce',runtime.producer,producerGroup,dx,dy,layout.slices);
      dispatch('aerial-volume-resolve',runtime.resolve,row.group,rx,ry,1);
    }catch(error){try{clear();}catch(cleanup){throw new AggregateError([error,cleanup],'Demand encode/cleanup failed',{cause:error});}throw error;}
  }
  return Object.freeze({encode,dispose(){if(disposed)return;disposed=true;clear();}});
}
