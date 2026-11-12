import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const detach=value=>JSON.parse(JSON.stringify(value));
const expectedSHA='f3b7f6fa62363dc3c92e6a19c24240e2654ca1fa355d30ecbe99f7ef9039b2d3';

/** CPU-only reconstruction of the actual current slow module. No AIRSPC input,
 * adapter/device access, resource allocation, pipeline compilation or rendering.
 * Group2 is captured from the actual Pro cache request, not a copied layout.
 */
export async function buildCurrentSolarCompileStage(){
  const h=await loadRayTransport('specular');
  const parameters={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
    lineLighting:true,globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,
    reliefDirectionalBounds:true,solarParentDirectionalBounds:true,
    reliefSourceCapability:'point-pair-v3-v4',cooperativeAtmosphere:false};
  const graph=h.manifest.buildSpecularTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),parameters);
  const code=graph.files['specular-solar-lighting.wgsl'];
  assert.equal(sha(code),expectedSHA,'Current Solar source drift: review actual retained module, never repin silently');
  const rhiSource=await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
  vm.runInNewContext(rhiSource,{window:h.window,GPUShaderStage:{COMPUTE:4},performance,console:{info(){}}});
  const factory=h.window.EngineWebGPUProPipelines,contracts=detach(factory.getProResourceContracts());
  let request=null;
  const metadataDevice={createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>({descriptor})};
  const api=await factory.createWebGPUProRenderPipelines(metadataDevice,{
    ...parameters,primaryTransmission:false,sceneBuffers:{},sceneTextures:{},localEmitterDemand:false,
    pipelineCache:{async getCompute(device,value){
      assert.equal(device,metadataDevice);value.assertOpen();
      if(sha(value.code)===expectedSHA){assert.equal(request,null,'Unique Solar cache request required');request=value;}
      return Object.freeze({metadataOnly:true});
    }},
  });
  try{await api.compilePass('specularSolarLighting',{quiet:true});}
  finally{await api.stopCompilation();}
  assert.ok(request,'Actual Pro compiler did not request the pinned Solar module');
  assert.equal(request.code,code);assert.equal(request.entryPoint,'specularMain');
  const bindGroups=detach(request.bindGroups);
  assert.equal(bindGroups.length,3);assert.equal(contracts.sceneGroup,0);assert.equal(contracts.targetGroup,1);
  assert.deepEqual(bindGroups[0],{entries:contracts.sceneLayout});
  assert.deepEqual(bindGroups[1],{entries:contracts.layouts[contracts.passLayouts.specular]});
  return {stage:{code,entryPoint:request.entryPoint,bindGroups},sourceSHA256:expectedSHA,
    provenance:{stageId:'specularSolarLighting',file:'specular-solar-lighting.wgsl',parameters,
      rhiSourceSHA256:sha(rhiSource),contractsSHA256:sha(JSON.stringify(contracts)),
      layoutOrigin:'Actual Pro pipeline-cache request; groups0/1 authenticated against getProResourceContracts',
      recordStride:graph.manifest.bytesPerPixel,defaultActivated:false,
      scope:'CPU source/layout reconstruction only; prepares an isolated exact current Dawn compile, not a rendering candidate or GPU acceptance'}};
}
