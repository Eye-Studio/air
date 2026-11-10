import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';
import {applySecondaryTransportOrigins} from '../shaders/webgpu/secondary-transport-origins.mjs';
import {restoreBeforeSecondaryOriginHost} from './helpers/secondary-origin-host-revision.mjs';
import {createHash} from 'node:crypto';

test('reviewed optional-host reversal preserves prior whole-file pins and rejects unrelated source drift',()=>{
  for(const [path,pin]of [
    ['rhi/webgpu.js','26782261f285ed27b0a8835a95216583393a9b16cfdaf2ebd56ea944d8af9e87'],
    ['rhi/webgpu-pro-pipelines.js','8cd68a44afa19aa1d009a84c50278b328527b6d6977eef81846b945ec7e14411'],
    ['native/tools/assemble-shaders.mjs','e589533760bc7ff9df8f5ab91975bf79926b70b599bc8607b59641f95605ead6'],
    ['env/browser/modules.mjs','1fed355dcc022c78ad821ff714b96fef869a6a8df193103e421e545a163844f3'],
  ]){
    const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
    const restored=restoreBeforeSecondaryOriginHost(source);
    assert.equal(createHash('sha256').update(restored).digest('hex'),pin);
    assert.equal(restoreBeforeSecondaryOriginHost(restored),restored);
    assert.throws(()=>restoreBeforeSecondaryOriginHost(source+'\n// unrelated delta\n'),/Unreviewed/);
  }
});

test('browser transport opt-in applies once per graph bank before compilation, never to atomic passes',async()=>{
  const actual=await loadRayTransport('glass');
  for(const enabled of [false,true]){
    const applied=[],compiled=[];
    const catalogs={direct:actual.manifest.DIRECT_TRANSPORT_STAGES,glass:actual.manifest.getGlassTransportStages({primaryWater:false}),
      specular:actual.manifest.getSpecularTransportStages({primaryWater:false}),glossy:actual.manifest.GLOSSY_TRANSPORT_STAGES};
    const manifest={...actual.manifest,createRuntimeRaySourceProvider:ray=>ray,buildRayPassWGSL:(_ray,id)=>'atomic:'+id};
    for(const [id,stages]of Object.entries(catalogs))manifest['build'+id[0].toUpperCase()+id.slice(1)+'TransportWGSL']=(_ray,params)=>({
      manifest:{bytesPerPixel:16,entryPoint:id+'Main'},files:Object.fromEntries(stages.map(s=>[s.file,'graph:'+id+':'+params.reliefSourceCapability+':'+params.cloudTransport]))});
    const selector={functionRange(){},selectStageModuleSource(){}};
    const window={EngineRayPassManifest:manifest,EngineShaderChunks:{webgpuRay:{}},EngineWgslModuleSelector:selector,
      EngineReliefPreparationLease:{create:createReliefPreparationLease},
      EngineReflectionDemand:{foldColorPasses:ids=>ids},EngineSecondaryTransportOrigins:{apply(graph,dependencies){
        assert.equal(dependencies,selector);assert.ok(!graph.manifest.secondaryOriginPolicy);applied.push(graph);
        return {...graph,manifest:{...graph.manifest,secondaryOriginPolicy:'test'},
          files:Object.fromEntries(Object.entries(graph.files).map(([file,code])=>[file,'origins:'+code]))};
      }}};
    vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),
      {window,GPUShaderStage:{COMPUTE:4},console:{info(){}},performance});
    const api=await window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines({createBindGroupLayout:x=>x,createPipelineLayout:x=>x},{
      maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false,globalRelief:true,
      reliefSourceCapability:'overview-v1',secondaryTransportOrigins:enabled,sceneBuffers:{},sceneTextures:{},
      pipelineCache:{async getCompute(_device,descriptor){compiled.push(descriptor.code);return {code:descriptor.code};}}});
    try{
      await api.compileReflectionPasses({skipGlossy:false,skipIndirect:false});
      const transaction=await api.prepareReliefSourceCapability('full');transaction.commit();transaction.dispose();
      assert.equal(applied.length,enabled?8:0);
      assert.ok(compiled.some(code=>code.startsWith('atomic:')));
      for(const code of compiled.filter(code=>code.includes('graph:')))assert.equal(code.startsWith('origins:'),enabled);
      for(const code of compiled.filter(code=>code.includes('atomic:')))assert.ok(code.startsWith('atomic:'));
    }finally{await api.stopCompilation();}
  }
});

test('native experimental export rejects invalid flags and default output without writing shaders',()=>{
  const cwd=new URL('../',import.meta.url),script='native/tools/assemble-shaders.mjs';
  for(const [flag,args,message]of [['true',[],'Strict AIR_SECONDARY_TRANSPORT_ORIGINS'],
    ['1',[],'isolated --out-dir'],['1',['--out-dir','native/shaders/generated'],'cannot overwrite default']]){
    const result=spawnSync(process.execPath,[script,...args],{cwd,encoding:'utf8',env:{...process.env,AIR_SECONDARY_TRANSPORT_ORIGINS:flag}});
    assert.notEqual(result.status,0);assert.ok(result.stderr.includes(message),result.stderr);
  }
});

test('isolated native export emits exactly the shared transformed stage sources and preserves default atomic files',async()=>{
  const root=mkdtempSync(join(tmpdir(),'air-secondary-origin-'));
  assert.ok(resolve(root).startsWith(resolve(tmpdir())+ (process.platform==='win32'?'\\':'/')));
  const h=await loadRayTransport('glass');
  try{
    for(const [name,flag]of [['default','0'],['origins','1']]){
      const result=spawnSync(process.execPath,['native/tools/assemble-shaders.mjs','--out-dir',join(root,name)],{
        cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:90000,maxBuffer:4*1024*1024,
        env:{...process.env,AIR_SECONDARY_TRANSPORT_ORIGINS:flag}});
      assert.equal(result.status,0,result.stderr||String(result.error));
    }
    const base=JSON.parse(readFileSync(join(root,'default','ray-staged-manifest.json')));
    const candidate=JSON.parse(readFileSync(join(root,'origins','ray-staged-manifest.json')));
    let changed=0;
    for(const old of base.graphs){
      const next=candidate.graphs.find(graph=>graph.id===old.id);assert.ok(next);
      assert.equal(next.bytesPerPixel,old.bytesPerPixel);assert.deepEqual(next.stages,old.stages);
      const graph={manifest:old.manifest,files:Object.fromEntries(old.stages.map(stage=>[
        stage.file.split('/').at(-1),readFileSync(join(root,'default',stage.file),'utf8')]))};
      const expected=applySecondaryTransportOrigins(graph,h.window.EngineWgslModuleSelector);
      assert.deepEqual(next.manifest,expected.manifest);
      for(const stage of next.stages){
        const file=stage.file.split('/').at(-1),source=readFileSync(join(root,'origins',stage.file),'utf8');
        assert.equal(source,expected.files[file]);if(source!==graph.files[file])changed++;
      }
    }
    assert.ok(changed>0);
    assert.deepEqual(readFileSync(join(root,'default','ray.wgsl')),readFileSync(join(root,'origins','ray.wgsl')));
  }finally{rmSync(root,{recursive:true,force:true});}
});
