import {FOREST_GRASS_POLICY as P,FOREST_GRASS_DENSE_POLICY} from '../engine/render/forest-grass-instances.mjs';
import {createForestGrassWGSL,createForestGrassBladeMesh,FOREST_GRASS_VERTEX_LAYOUTS} from '../shaders/webgpu/forest-grass.mjs';
import {staticSunShadowReceiverEntries} from '../shaders/webgpu/static-sun-shadow.mjs';
import {disabledSunShadowReceiver} from '../engine/render/static-sun-shadow-receiver.mjs';
import {cascadedSunShadowReceiverEntries} from '../shaders/webgpu/cascaded-sun-shadow-receiver.mjs';
import {disabledCascadedSunShadowReceiver} from '../engine/render/cascaded-sun-shadow-receiver.mjs';

/** Explicit forest opt-in; creation/OFF allocates nothing. Color/sampler, MRTs,
 * immutable pre-raster sceneHit and static-Sun map are borrowed, never destroyed. */
export function createForestGrassPass(device,{enabled=false,staticSunShadows=true,cascadedSunShadows=false,maxViews=4,maxResidentTiles=P.maxTiles,profile='standard'}={}){
 if(typeof enabled!=='boolean'||typeof staticSunShadows!=='boolean'||!Number.isInteger(maxViews)||maxViews<1||maxViews>4
  ||!Number.isInteger(maxResidentTiles)||maxResidentTiles<1||maxResidentTiles>P.maxTiles)throw RangeError('Forest grass pass options');
 if(!['standard','dense'].includes(profile))throw TypeError('Unknown forest grass profile');
 const instancePolicy=profile==='dense'?FOREST_GRASS_DENSE_POLICY:P;
 if(typeof cascadedSunShadows!=='boolean'||cascadedSunShadows&&!staticSunShadows)throw TypeError('Cascaded grass shadows require static Sun shadows');
 const shadowBytes=cascadedSunShadows?224:144;
 const disabledReceiver=cascadedSunShadows?disabledCascadedSunShadowReceiver:disabledSunShadowReceiver;
 const tiles=new Map(),slots=[],owned=[],fences=new Set(),usedViews=new Set(),submissions=new WeakMap();
 const alignment=device.limits?.minUniformBufferOffsetAlignment??256;
 if(!Number.isSafeInteger(alignment)||alignment<1||(alignment&(alignment-1))!==0)throw RangeError('Grass uniform alignment');
 const uniformStride=Math.ceil(416/alignment)*alignment;
 let closed=false,ready=false,started=false,preparing=null,pipeline,layout,shadowLayout,emptyShadow,vertex,index,current=null,serial=0,fault=null;
 const alive=()=>{if(closed)throw Error('Forest grass pass disposed');if(fault)throw fault;};
 const own=r=>(owned.push(r),r);
 const buffer=(label,size,usage)=>{
  if(size>(device.limits?.maxBufferSize??268435456))throw RangeError('Grass device buffer budget');
  return device.createBuffer({label,size,usage});
 };
 const destroyOwned=()=>{
  for(const entry of tiles.values())entry.buffer.destroy();tiles.clear();
  for(const r of owned.splice(0))r.destroy();slots.length=0;
 };
 // Failed fences quarantine tiles until actual device loss, not an invented
 // successful retirement. The device owner remains responsible for recovery.
 device.lost?.then(()=>{closed=true;destroyOwned();},()=>{});
 const release=keys=>{for(const key of keys){const entry=tiles.get(key);if(entry)entry.refs--;}};
 function getTile(tile){
  let entry=tiles.get(tile.key);
  if(entry){if(entry.source.domain!==tile.domain)throw Error('Grass tile identity collision: create new owner for changed terrain/seed');entry.last=++serial;return entry;}
  if(tiles.size>=maxResidentTiles){
   const victim=[...tiles.entries()].filter(([,value])=>value.refs===0).sort((a,b)=>a[1].last-b[1].last)[0];
   if(!victim)throw Error('Grass GPU tile budget pinned by pending/in-flight views');
   victim[1].buffer.destroy();tiles.delete(victim[0]);
  }
  const b=buffer('forest-grass-instances',Math.max(32,tile.data.byteLength),32|8);
  try{if(tile.data.byteLength)device.queue.writeBuffer(b,0,tile.data);}catch(e){b.destroy();throw e;}
  entry={buffer:b,source:tile,refs:0,last:++serial};tiles.set(tile.key,entry);return entry;
 }
 return {
  setEnabled(value){alive();if(typeof value!=='boolean')throw TypeError('Grass enable must be boolean');enabled=value;},
  async prepare(){
   alive();if(!enabled)return false;if(preparing)return preparing;
   preparing=(async()=>{
    try{
     layout=device.createBindGroupLayout({entries:[{binding:0,visibility:3,buffer:{type:'uniform',minBindingSize:416,hasDynamicOffset:true}},
      {binding:1,visibility:2,sampler:{type:'filtering'}},{binding:2,visibility:2,texture:{sampleType:'float'}},
      {binding:3,visibility:2,texture:{sampleType:'unfilterable-float'}}]});
     shadowLayout=staticSunShadows?device.createBindGroupLayout({entries:(cascadedSunShadows?cascadedSunShadowReceiverEntries:staticSunShadowReceiverEntries)(2)}):null;
     const module=device.createShaderModule({label:'forest-grass',code:createForestGrassWGSL({staticSunShadows,cascadedSunShadows})});
     const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
     if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));alive();
     pipeline=await device.createRenderPipelineAsync({label:'forest-grass',layout:device.createPipelineLayout({bindGroupLayouts:[layout,...(shadowLayout?[shadowLayout]:[])]}),
      vertex:{module,entryPoint:'vsMain',buffers:FOREST_GRASS_VERTEX_LAYOUTS},fragment:{module,entryPoint:'fsMain',
       targets:[{format:'rgba16float'},{format:'rgba32float'},{format:'rgba16float'}]},
      primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}});
     alive();const mesh=createForestGrassBladeMesh();
     vertex=own(buffer('forest-grass-blade',mesh.vertices.byteLength,32|8));device.queue.writeBuffer(vertex,0,mesh.vertices);
     index=own(buffer('forest-grass-indices',mesh.indices.byteLength,16|8));device.queue.writeBuffer(index,0,mesh.indices);
     if(shadowLayout)emptyShadow=own(device.createTexture({label:'forest-grass-disabled-shadow',size:[1,1],format:'depth32float',usage:4}));
     ready=true;return true;
    }catch(e){fault=e;for(const r of owned.splice(0))r.destroy();throw e;}
   })();return preparing;
  },
  beginFrame(){alive();if(current)throw Error('Submit/discard grass encoder before beginFrame');usedViews.clear();started=true;},
  encode(encoder,selection,{viewSlot=0,frame,viewport,colorView,hitView,materialView,sceneHitView,depthView,colorMap,sampler,sunShadow}={}){
   alive();if(!enabled)return {draws:0,instances:0};
   if(typeof encoder?.beginRenderPass!=='function')throw TypeError('Grass render encoder required');
   if(!ready||!started)throw Error('Prepare and begin grass frame before encode');
   if(!Number.isInteger(viewSlot)||viewSlot<0||viewSlot>=maxViews||usedViews.has(viewSlot))throw RangeError('Grass per-view slot already used/out of range');
   if(current&&current.encoder!==encoder)throw Error('Grass encoder owner mismatch');
   if(!(frame instanceof Float32Array)||frame.length!==104||!frame.every(Number.isFinite)||frame.slice(48,51).some(v=>v!==0))throw RangeError('Grass requires rigid 416B camera-relative ABI');
   if(!viewport||![viewport.x,viewport.y,viewport.width,viewport.height].every(Number.isSafeInteger)||viewport.x<0||viewport.y<0||viewport.width<1||viewport.height<1)throw RangeError('Grass viewport');
   if(!colorView||!hitView||!materialView||!sceneHitView||sceneHitView===hitView||!depthView||!colorMap||!sampler)throw Error('Grass borrowed targets/material and immutable scene hit required');
   if(!Array.isArray(selection?.tiles)||selection.tiles.length>P.maxDraws)throw RangeError('Grass draw budget');
   let instances=0;const keys=new Set();
   for(const {tile,count}of selection.tiles){
    if(!tile||!tile.domain||typeof tile.key!=='string'||keys.has(tile.key)||!Array.isArray(tile.origin)||tile.origin.length!==3||!tile.origin.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e7)
     ||(tile.domain.profile??'standard')!==profile
     ||!(tile.data instanceof Float32Array)||tile.data.length%8||tile.data.length>instancePolicy.instancesPerTile*8
     ||tiles.get(tile.key)?.source.domain!==tile.domain&&!tile.data.every(Number.isFinite)
     ||!Number.isInteger(count)||count<1||count>tile.data.length/8)throw RangeError('Grass tile instance ABI/budget');
    keys.add(tile.key);instances+=count;
   }
   if(instances>P.maxInstances||keys.size>maxResidentTiles)throw RangeError('Grass instance/resident budget');
   const shadowPacket=shadowLayout?(sunShadow?.receiver??disabledReceiver()):null;
   if(shadowPacket&&(!(shadowPacket instanceof Float32Array)||shadowPacket.byteLength!==shadowBytes||!shadowPacket.every(Number.isFinite)))throw RangeError('Grass shadow receiver ABI');
   usedViews.add(viewSlot);if(!selection.tiles.length)return {draws:0,instances:0};
   current??={encoder,keys:new Set()};
   // One aligned upload per view; dynamic offsets select immutable draw packets.
   let slot=slots[viewSlot];
   if(!slot){slot={frame:own(buffer('forest-grass-view-frame',P.maxDraws*uniformStride,64|8)),
    staging:new Float32Array(P.maxDraws*uniformStride/4)};slots[viewSlot]=slot;}
   if(!slot.group||slot.colorMap!==colorMap||slot.sampler!==sampler||slot.sceneHitView!==sceneHitView){
    slot.group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:slot.frame,size:416}},
     {binding:1,resource:sampler},{binding:2,resource:colorMap},{binding:3,resource:sceneHitView}]});
    Object.assign(slot,{colorMap,sampler,sceneHitView});
   }
   let shadowGroup;
   if(shadowLayout){
    slot.shadow??=own(buffer('forest-grass-view-shadow',shadowBytes,64|8));
    device.queue.writeBuffer(slot.shadow,0,shadowPacket);
    const shadowView=sunShadow?.view??(slot.disabledView??=emptyShadow.createView());
    const nearView=cascadedSunShadows?(sunShadow?.nearView??(slot.disabledView??=emptyShadow.createView())):null;
    if(!slot.shadowGroup||slot.shadowView!==shadowView||slot.nearView!==nearView){
     slot.shadowGroup=device.createBindGroup({layout:shadowLayout,entries:[{binding:0,resource:{buffer:slot.shadow}},
      {binding:1,resource:shadowView},...(cascadedSunShadows?[{binding:2,resource:nearView}]:[])]});slot.shadowView=shadowView;slot.nearView=nearView;
    }
    shadowGroup=slot.shadowGroup;
   }
   const draws=selection.tiles.map(({tile,count},drawIndex)=>{
    const entry=getTile(tile);if(!current.keys.has(tile.key)){current.keys.add(tile.key);entry.refs++;}
    const byteOffset=drawIndex*uniformStride;
    const words=slot.staging.subarray(byteOffset/4,byteOffset/4+104);words.set(frame);
    for(const offset of [16,80])for(let axis=0;axis<3;axis++)
     words[offset+12+axis]+=tile.origin.reduce((s,v,i)=>s+frame[offset+i*4+axis]*v,0);
    return {entry,count,byteOffset};
   });
   device.queue.writeBuffer(slot.frame,0,slot.staging.subarray(0,draws.length*uniformStride/4));
   const pass=encoder.beginRenderPass({label:'forest-grass',colorAttachments:[colorView,hitView,materialView].map(view=>({view,loadOp:'load',storeOp:'store'})),
    depthStencilAttachment:{view:depthView,depthLoadOp:'load',depthStoreOp:'store'}});
   try{
    pass.setPipeline(pipeline);pass.setViewport(viewport.x,viewport.y,viewport.width,viewport.height,0,1);
    pass.setScissorRect(viewport.x,viewport.y,viewport.width,viewport.height);pass.setVertexBuffer(0,vertex);pass.setIndexBuffer(index,'uint16');
    if(shadowGroup)pass.setBindGroup(1,shadowGroup);
    for(const draw of draws){pass.setBindGroup(0,slot.group,[draw.byteOffset]);
     pass.setVertexBuffer(1,draw.entry.buffer);pass.drawIndexed(6,draw.count,0,0,0);}
   }finally{pass.end();}
   return {draws:draws.length,instances,triangles:instances*2};
  },
  afterSubmit(encoder){
   alive();if(submissions.has(encoder))return submissions.get(encoder);
   if(!current){started=false;return Promise.resolve();}
   if(current.encoder!==encoder)throw Error('Grass submit encoder mismatch');
   const pending=current;current=null;started=false;
   let work;try{work=device.queue.onSubmittedWorkDone();}catch(e){work=Promise.reject(e);}
   const fence=work.then(()=>release(pending.keys),e=>{fault=e;throw e;});
   submissions.set(encoder,fence);fences.add(fence);fence.then(()=>fences.delete(fence),()=>{});return fence;
  },
  discard(encoder){alive();if(!current)return;if(current.encoder!==encoder)throw Error('Grass discard encoder mismatch');release(current.keys);current=null;started=false;},
  stats(){return {ready,enabled,residentTiles:tiles.size,instanceBytes:[...tiles.values()].reduce((s,e)=>s+e.source.data.byteLength,0),
   uniformSlots:slots.filter(Boolean).length,uniformStride,pending:!!current,inFlight:fences.size};},
  async dispose(){
   if(closed)return;if(current)throw Error('Discard grass encoder before dispose');
   closed=true;if(preparing)await preparing.catch(()=>{});
   await Promise.all([...fences]);
   destroyOwned();
  },
 };
}
