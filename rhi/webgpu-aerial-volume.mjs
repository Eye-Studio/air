import {createAerialVolumeLayout} from '../engine/render/aerial-volume-layout.mjs';

/** OFF owner. Host pins resources through its submission fence, serializes eyes,
 * and discards the encoder if encode throws. Borrowed views are never destroyed. */
export function createAerialVolumeOwner({device,maxBytes}={}){
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1
    ||!Number.isSafeInteger(device?.limits?.maxTextureDimension3D)||device.limits.maxTextureDimension3D<1)
    throw RangeError('Explicit volume budgets and device 3D limit required');
  let texture=null,view=null,key=null,identity=null,producer=null,disposed=false;
  const resolves=new Map();
  function clear(){const old=texture;texture=view=key=identity=producer=null;resolves.clear();old?.destroy();}
  function encode({encoder,runtime,sceneBindGroup,views,input,targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX=0}={}){
    if(disposed)throw Error('Aerial volume owner disposed');
    if(![targetWidth,targetHeight,viewWidth,viewHeight].every(n=>Number.isSafeInteger(n)&&n>0&&n<=2**24)
      ||!Number.isSafeInteger(viewOffsetX)||viewOffsetX<0||viewOffsetX+viewWidth>targetWidth||viewHeight>targetHeight)
      throw RangeError('Invalid aerial volume view rectangle');
    if(typeof encoder?.beginComputePass!=='function'||!sceneBindGroup||!runtime?.producer||!runtime.resolve
      ||!runtime.producerLayout||!runtime.resolveLayout||!runtime.volumeConfig||!Object.isFrozen(runtime.volumeConfig))
      throw TypeError('Complete volume runtime and immutable config required');
    const source={litColor:'litColorView',fxScratch:'fxScratchView',fxTemp:'fxTempView'}[input];
    const keys=['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','fxColorView'];
    if(!source||!views?.[source]||keys.some(k=>!views[k]))throw TypeError('Volume views incomplete');
    if(views[source]===views.fxColorView)throw Error('Aerial volume input/output alias');
    const c=runtime.volumeConfig;
    const layout=createAerialVolumeLayout({width:viewWidth,height:viewHeight,tilePixels:c.tilePixels,
      depthSegments:c.depthSegments,farDistance:c.farDistance,depthScale:c.depthScale,
      maxTextureDimension3D:device.limits.maxTextureDimension3D,maxBytes});
    const workgroupLimit=device.limits.maxComputeWorkgroupsPerDimension??65535;
    if(!Number.isSafeInteger(workgroupLimit)||workgroupLimit<1
      ||[Math.ceil(layout.columns/8),Math.ceil(layout.rows/8),layout.slices,
        Math.ceil(viewWidth/8),Math.ceil(viewHeight/8)].some(n=>n>workgroupLimit))
      throw RangeError('Aerial volume dispatch exceeds device limit');
    const nextKey=JSON.stringify([layout.textureWidth,layout.rows,layout.slices]);
    const nextIdentity=[runtime.producerLayout,runtime.resolveLayout,...keys.map(k=>views[k])];
    try{
      if(!texture||key!==nextKey){
        clear();
        texture=device.createTexture({label:'aerial-volume-transfer',dimension:'3d',format:'rgba32float',
          size:[layout.textureWidth,layout.rows,layout.slices],usage:GPUTextureUsage.STORAGE_BINDING});
        view=texture.createView({dimension:'3d'});key=nextKey;
      }
      if(!identity||identity.some((v,i)=>v!==nextIdentity[i])){producer=null;resolves.clear();identity=nextIdentity;}
      producer ||= device.createBindGroup({layout:runtime.producerLayout,entries:[{binding:10,resource:view}]});
      let row=resolves.get(input);
      if(!row||row.source!==views[source]){
        const group=device.createBindGroup({layout:runtime.resolveLayout,entries:[
          ...[0,1,2,3].map(binding=>({binding,resource:views[`gbufHit${binding}View`]})),
          {binding:5,resource:views.fxColorView},{binding:9,resource:views[source]},{binding:10,resource:view}]});
        row={source:views[source],group};resolves.set(input,row);
      }
      const dispatch=(label,pipeline,group,x,y,z)=>{
        const pass=encoder.beginComputePass({label});
        try{pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,group);pass.dispatchWorkgroups(x,y,z);}
        finally{pass.end();}
      };
      dispatch('aerial-volume-produce',runtime.producer,producer,Math.ceil(layout.columns/8),Math.ceil(layout.rows/8),layout.slices);
      dispatch('aerial-volume-resolve',runtime.resolve,row.group,Math.ceil(viewWidth/8),Math.ceil(viewHeight/8),1);
    }catch(error){try{clear();}catch(cleanup){throw new AggregateError([error,cleanup],'Volume encode/cleanup failed',{cause:error});}throw error;}
  }
  return Object.freeze({encode,dispose(){if(disposed)return;disposed=true;clear();}});
}
