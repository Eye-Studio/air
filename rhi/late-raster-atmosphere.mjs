import {createLateRasterAtmosphereWGSL} from '../shaders/webgpu/late-raster-atmosphere.mjs';

/** A pipeline-only owner: frame uniforms, scene resources and target groups
 * remain borrowed from Pro. No duplicate frame ABI or atmosphere formula. */
export async function createLateRasterAtmospherePass(device,{root,maxSpheres}){
 const contracts=root.EngineWebGPUProPipelines.getProResourceContracts();
 const ray=root.EngineRayPassManifest.createRuntimeRaySourceProvider(root.EngineShaderChunks.webgpuRay);
 const source=root.EngineRayPassManifest.buildRayPassWGSL(ray,'atmosphere',{
  maxSpheres,worldGeometry:true,orbitalGeometry:false,primaryWater:false,lineLighting:false,
  globalRelief:false,cloudTransport:false,pruneStageFunctions:false,primarySkyDeferred:false});
 const code=createLateRasterAtmosphereWGSL(source,root.EngineWgslModuleSelector);
 const scene=device.createBindGroupLayout({entries:contracts.sceneLayout});
 const targets=device.createBindGroupLayout({entries:contracts.layouts.atmosphere});
 const module=device.createShaderModule({label:'late-raster-atmosphere',code});
 const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
 if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
 const pipeline=await device.createComputePipelineAsync({label:'late-raster-atmosphere',
  layout:device.createPipelineLayout({bindGroupLayouts:[scene,targets]}),compute:{module,entryPoint:'atmosphereMain'}});
 let closed=false;
 return {
  encode(encoder,{sceneGroup,targetGroup,width,height}){
   if(closed)throw Error('Late raster atmosphere disposed');
   if(![width,height].every(v=>Number.isSafeInteger(v)&&v>0)||!sceneGroup||!targetGroup)throw TypeError('Late raster atmosphere view/resources required');
   const pass=encoder.beginComputePass({label:'late-raster-atmosphere'});
   try{pass.setPipeline(pipeline);pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,targetGroup);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}finally{pass.end();}
  },
  dispose(){closed=true;},
 };
}
