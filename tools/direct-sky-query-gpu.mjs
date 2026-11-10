import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {spawnSync} from 'node:child_process';

export async function run([dawn,destination,referenceFolder,variant='sky']) {
  assert.ok(['sky','storage'].includes(variant));
  const storagePolicy=variant==='storage';if(storagePolicy)assert.ok(referenceFolder);
  const out=resolve(destination);await mkdir(out);
  const pins={},save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  const archive=await readFile(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip',import.meta.url));
  assert.equal(createHash('sha256').update(archive).digest('hex'),'2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810');
  const retained=unzipSync(archive),raw=name=>Buffer.from(retained[name]);
  const h=await loadRayTransport('direct');
  const params=JSON.parse(raw('direct-params.json'));
  const base=h.manifest.buildDirectTransportWGSL(h.ray,params);
  const candidate=storagePolicy?h.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base)
    :h.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(base);
  let reference=null;
  if(referenceFolder){
    const root=resolve(referenceFolder),report=JSON.parse(await readFile(join(root,'report.json')));
    assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
    const owner=JSON.parse(await readFile(join(root,'owner.json')));assert.equal(owner.passed,true);
    for(const [name,pin]of Object.entries(report.pins)){
      const bytes=await readFile(join(root,name));assert.equal(bytes.length,pin.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
    }
    if(!storagePolicy)for(const [file,code]of Object.entries(candidate.files))
      assert.equal(code,await readFile(join(root,'assembled-'+file),'utf8'));
    assert.equal(base.files['direct-prepare.wgsl'],await readFile(join(root,'baseline-directPrepare.wgsl'),'utf8'));
    reference={root,report};await save('reference-report.json',report);await save('reference-owner.json',owner);
  }
  const context={window:h.window,GPUBufferUsage:null,URLSearchParams};
  vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),context);
  const contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();
  for(const path of ['tools/direct-sky-query-gpu.mjs','shaders/webgpu/ray-direct-sky-query-builder.js',
    'rhi/webgpu-glass-transport.js','rhi/glass-transport-plan.js'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  if(storagePolicy)await save('source-shaders__webgpu__ray-direct-query-composer.js',
    await readFile(new URL('../shaders/webgpu/ray-direct-query-composer.js',import.meta.url)));
  await save('contracts.json',contracts);await save('params.json',params);await save('manifest.json',candidate.manifest);
  const nativeValidator=resolve('native/target/debug/wgsl-validate.exe'),naga=[];
  for(const [file,code]of Object.entries(candidate.files)){
    await save('assembled-'+file,code);
    const result=spawnSync(nativeValidator,[],{input:code,encoding:'utf8'});
    naga.push({file,sha256:createHash('sha256').update(code).digest('hex'),exitCode:result.status,stdout:result.stdout,stderr:result.stderr});
    await writeFile(join(out,'naga.json'),JSON.stringify(naga,null,2));
    assert.equal(result.status,0,file+': '+result.stderr);
  }
  const W=33,H=17,N=W*H,normalize=a=>{const d=Math.hypot(...a);return a.map(x=>x/d);};
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const originalFrame=new Float32Array(128);
  new Uint8Array(originalFrame.buffer).set(raw('frame.bin'));
  const planetUp=normalize([0,1,2].map(i=>originalFrame[4+i]-originalFrame[56+i]));
  const cases=[
    ...[0,.49,.5,.5000001,1].map(atmosphere=>({name:'planet-air-'+atmosphere,atmosphere})),
    {name:'planet-night',atmosphere:1,night:true},
    {name:'planet-grazing',atmosphere:1,grazing:true},
    {name:'orbit-outward',atmosphere:1,altitude:200000},
    ...[.49,.5,.75,1,1.00000012].map(radius=>({name:'small-'+radius,atmosphere:1,radius})),
    {name:'small-half-air',atmosphere:.5,radius:.75},
    {name:'small-night',atmosphere:1,radius:.75,night:true},
  ];
  await save('cases.json',cases);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],records=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:8}});
    const owned=[],owners=[],own=x=>(owned.push(x),x);let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const buffer=(data,usage)=>{const numeric=typeof data==='number';const b=own(device.createBuffer({size:numeric?data:data.byteLength,
      usage:usage|(numeric?0:GPUBufferUsage.COPY_DST)}));if(!numeric)device.queue.writeBuffer(b,0,data);return b;};
    const mapped=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
    const cache=new Map();
    const compile=async(name,code,layout)=>{
      await save(name+'.wgsl',code);await writeFile(join(out,'progress.json'),JSON.stringify({phase:'compile',name}));
      const key=code,prior=cache.get(key);if(prior?.layout===layout){compiles.push({name,ms:0,cached:true});return prior.pipeline;}
      const start=performance.now(),module=device.createShaderModule({code});
      const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum,linePos:m.linePos}));
      await save(name+'-diagnostics.json',diagnostics);
      assert.deepEqual(diagnostics.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:'directMain'}});
      compiles.push({name,ms:performance.now()-start,cached:false});cache.set(key,{layout,pipeline});
      await writeFile(join(out,'compiles.json'),JSON.stringify(compiles,null,2));return pipeline;
    };
    try{
      device.pushErrorScope('validation');scoped=true;
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
      const resources=new Map([[0,buffer(512,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)]]);
      for(const b of [1,6,7,12,16,17,18]){const data=raw('scene-'+b+'.bin');resources.set(b,buffer(data,storage));await save('scene-'+b+'.bin',data);}
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:dummy},new Uint8Array([90,105,65,255]),{bytesPerRow:4},[1,1]);
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
      const sceneLayout=device.createBindGroupLayout({entries:contracts.sceneLayout});
      const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:contracts.sceneLayout.map(e=>({binding:e.binding,
        resource:e.buffer?{buffer:resources.get(e.binding)}:e.binding===2?sampler:dummy.createView()}))});
      const effectsKey=contracts.passLayouts.direct,effectsLayout=device.createBindGroupLayout({entries:contracts.layouts[effectsKey]});
      const targets=new Map();for(const b of contracts.bindings[effectsKey])targets.set(b,own(device.createTexture({size:[W,H],
        format:b===0?'rgba32float':'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC})));
      const effectsGroup=device.createBindGroup({layout:effectsLayout,entries:contracts.bindings[effectsKey].map(binding=>({binding,resource:targets.get(binding).createView()}))});
      const hit0=new Float32Array(N*4),other=new Uint16Array(N*4);
      for(let i=0;i<N;i++){hit0.set([0,1,0,-1],i*4);other[i*4+3]=0xbc00;}
      device.queue.writeTexture({texture:targets.get(0)},hit0,{bytesPerRow:W*16},[W,H]);await save('hit0.bin',hit0);
      for(const b of [1,2,3])device.queue.writeTexture({texture:targets.get(b)},b===2?other:new Uint16Array(N*4),{bytesPerRow:W*8},[W,H]);
      const layouts=Object.fromEntries(['write','read'].map(key=>[key,device.createBindGroupLayout({entries:[
        {binding:0,visibility:4,buffer:{type:key==='write'?'storage':'read-only-storage'}},
        {binding:1,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}}]})]));
      const pipelineLayouts=Object.fromEntries(['write','read'].map(key=>[key,device.createPipelineLayout({bindGroupLayouts:[sceneLayout,effectsLayout,layouts[key]]})]));
      context.GPUBufferUsage=GPUBufferUsage;
      for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])vm.runInNewContext(await readFile(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
      const catalog=storagePolicy?candidate.manifest.stageCatalog:h.window.EngineDirectSkyQueryBuilder.getStageCatalog();
      const skyStages=storagePolicy?catalog.filter(s=>['directPrepare','directSkyViewBody','directSkySunPrepare',
        'directSkySunBody','directSkyResolve','directCompose'].includes(s.id))
        :catalog.filter(s=>!['directLighting','directSolarVisibility','directSolarLighting'].includes(s.id));
      const baseStages=h.manifest.DIRECT_TRANSPORT_STAGES.filter(s=>['directPrepare','directCompose'].includes(s.id));
      const banks={};
      const createOwner=(name,graph,stages,pipelines)=>{
        let scratch;
        const host={limits:device.limits,createBindGroup:d=>device.createBindGroup(d),createBuffer(d){
          const isScratch=d.label==='direct-tile-scratch';const b=device.createBuffer(isScratch?{...d,usage:d.usage|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}:d);
          if(isScratch)scratch=b;return b;}};
        const owner=h.window.EngineWebGPUGlassTransport.createWebGPUTransport({device:host,layouts,recordStride:graph.manifest.bytesPerPixel,
          targetWidth:W,targetHeight:H,stages,label:'direct',preferredTileEdge:128});owners.push(owner);
        const read=buffer(scratch.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
        const scratchPoison=storagePolicy?buffer(new Uint32Array(scratch.size/4).fill(0x7fc01234),GPUBufferUsage.COPY_SRC):null;
        return{name,owner,graph,stages,pipelines,scratch,read,scratchPoison};
      };
      const variants=reference?[['candidate',candidate,skyStages]]:[['baseline',base,baseStages],['candidate',candidate,skyStages]];
      for(const [name,graph,stages]of variants){
        const pipelines={};for(const s of stages)pipelines[s.id]=await compile(name+'-'+s.id,graph.files[s.file],pipelineLayouts[s.readonly?'read':'write']);
        banks[name]=createOwner(name,graph,stages,pipelines);
      }
      const pitch=Math.ceil(W*8/256)*256,read=buffer(pitch*H,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poison=buffer(new Uint16Array(pitch*H/2).fill(0x7e00),GPUBufferUsage.COPY_SRC);
      const capture=async(b,preserveState=false)=>{
        b.owner.beginFrame();const encoder=device.createCommandEncoder();
        if(b.scratchPoison&&!preserveState)encoder.copyBufferToBuffer(b.scratchPoison,0,b.scratch,0,b.scratch.size);
        encoder.copyBufferToTexture({buffer:poison,bytesPerRow:pitch},{texture:targets.get(4)},[W,H]);
        b.owner.encode(encoder,b.pipelines,sceneGroup,effectsGroup,W,H,0);
        encoder.copyTextureToBuffer({texture:targets.get(4)},{buffer:read,bytesPerRow:pitch},[W,H]);
        encoder.copyBufferToBuffer(b.scratch,0,b.read,0,b.scratch.size);
        device.queue.submit([encoder.finish()]);const padded=await mapped(read),state=await mapped(b.read);
        const bytes=Buffer.concat(Array.from({length:H},(_,y)=>padded.subarray(y*pitch,y*pitch+W*8)));return{bytes,state};
      };
      for(const c of cases){
        const f=originalFrame.slice();f[0]=W;f[1]=H;f[2]=0;f[107]=0;f[46]=c.atmosphere;
        let forward,right,up,sun;
        if(c.radius!==undefined){
          f.set([0,0,0],56);f[89]=Math.fround(c.radius);f.set([0,0,2],4);f[59]=2-f[89];f[27]=0;f[31]=0;
          forward=c.radius>1?[0,0,1]:[0,0,-1];right=normalize(cross([0,1,0],forward));up=cross(forward,right);
          sun=c.night?[0,0,-1]:[0,1,0];for(const b of [16,18])device.queue.writeBuffer(resources.get(b),0,new Float32Array(128));
        }else{
          const altitude=c.altitude??10000;f.set(planetUp.map((v,i)=>originalFrame[4+i]+v*altitude),4);
          f[59]=Math.hypot(...[0,1,2].map(i=>f[4+i]-f[56+i]))-f[89];
          forward=planetUp;right=normalize(cross([0,1,0],forward));up=cross(forward,right);
          sun=c.night?planetUp.map(v=>-v):c.grazing?normalize(right.map((v,i)=>v+planetUp[i]*.001)):planetUp;
          for(const b of [16,18])device.queue.writeBuffer(resources.get(b),0,raw('scene-'+b+'.bin'));
        }
        f.set(forward,72);f.set(right,76);f.set(up,80);f.set(sun,40);
        device.queue.writeBuffer(resources.get(0),0,f);await save(c.name+'-frame.bin',f);
        await writeFile(join(out,'progress.json'),JSON.stringify({phase:'execute',name:c.name}));
        if(reference)assert.deepEqual(Buffer.from(f.buffer),await readFile(join(reference.root,c.name+'-frame.bin')));
        const a=reference?{bytes:await readFile(join(reference.root,c.name+'-baseline.bin'))}:await capture(banks.baseline);
        const b=await capture(banks.candidate);let maxUlp=0,positive=0;
        for(let i=0;i<N;i++)for(let ch=0;ch<4;ch++){
          const x=a.bytes.readUInt16LE(i*8+ch*2),y=b.bytes.readUInt16LE(i*8+ch*2);
          const vx=decodeHalf(x),vy=decodeHalf(y);assert.ok(Number.isFinite(vx)&&Number.isFinite(vy)&&vx>=0&&vy>=0);
          if(ch===3){assert.equal(vx,1);assert.equal(vy,1);}else{maxUlp=Math.max(maxUlp,Math.abs(x-y));if(vx>1e-5)positive++;}
        }
        assert.ok(maxUlp<=1,c.name+' exceeds one F16 output ULP: '+maxUlp);
        const mask=b.state.readUInt32LE(36);
        for(let pixel=0;pixel<N;pixel++){
          const start=pixel*464,expected=b.state.readUInt32LE(start+36);
          assert.equal(b.state.readUInt32LE(start+24),2);assert.equal(b.state.readUInt32LE(start+32),0);
          for(let slot=0;slot<13;slot++)assert.equal(b.state.readUInt32LE(start+48+slot*32+28),(expected&(1<<slot))?3:0);
        }
        await save(c.name+'-baseline.bin',a.bytes);await save(c.name+'-candidate.bin',b.bytes);await save(c.name+'-scratch.bin',b.state);
        records.push({name:c.name,maxUlp,positive,mask,error:0});
        await writeFile(join(out,'records.json'),JSON.stringify(records,null,2));
      }
      assert.ok(records.find(r=>r.name==='planet-air-1').positive>N,'Nonvacuous scattering required');
      assert.equal(records.find(r=>r.name==='planet-air-0.5').mask&1,0);
      assert.equal(records.find(r=>r.name==='planet-air-0.5').mask,8190);
      const controls=[
        {name:'missing-view',frame:'small-1',omit:'directSkyViewBody'},
        {name:'missing-sun-prepare',frame:'planet-air-1',omit:'directSkySunPrepare'},
        {name:'missing-sun-body',frame:'planet-air-1',omit:'directSkySunBody'},
        {name:'truncated-sun',frame:'planet-air-1',truncated:true},
        {name:'missing-resolve',frame:'planet-air-1',omit:'directSkyResolve'},
        {name:'stale-init',frame:'planet-air-1',omit:'directPrepare',stale:true},
      ];
      const negatives=[];
      for(const c of controls){
        const f=new Float32Array(128);new Uint8Array(f.buffer).set(await readFile(join(out,c.frame+'-frame.bin')));
        device.queue.writeBuffer(resources.get(0),0,f);await save('negative-'+c.name+'-frame.bin',f);
        for(const b of [16,18])device.queue.writeBuffer(resources.get(b),0,c.frame.startsWith('small')?new Float32Array(128):raw('scene-'+b+'.bin'));
        const stages=skyStages.filter(s=>s.id!==c.omit).map(s=>c.truncated&&s.id==='directSkySunBody'?{...s,workgroupsZ:1}:s);
        const bad=createOwner(c.name,candidate,stages,banks.candidate.pipelines);
        if(c.stale){const seed=await capture(banks.candidate);device.queue.writeBuffer(bad.scratch,0,seed.state);await save('negative-'+c.name+'-seed.bin',seed.state);}
        const result=await capture(bad,c.stale);let invalid=0;
        for(let pixel=0;pixel<N;pixel++)if(result.state.readUInt32LE(pixel*464+32)!==0||result.state.readUInt32LE(pixel*464+24)!==2)invalid++;
        assert.equal(invalid,N,c.name+' must not look completed');
        await save('negative-'+c.name+'-output.bin',result.bytes);await save('negative-'+c.name+'-scratch.bin',result.state);
        negatives.push({name:c.name,invalid,pixels:N});
      }
      await save('negatives.json',negatives);
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
    }finally{
      await device.queue.onSubmittedWorkDone();for(const owner of owners)owner.dispose();
      if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{error:error?.message,errors});}
      for(const r of owned.reverse())r.destroy();closing=true;device.destroy();await lost;
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{passed:true,scope:'Controlled primary sky preparation only, not full Direct/game/FPS',
    ...(storagePolicy?{variant:'storage'}:{}),
    referenceKind:reference?'Retained canonical pixels; exact packets/sources authenticated':'Canonical GPU stages in this process',
    width:W,height:H,compiles,records,errors,pins,tolerance:'At most one positive F16 output ULP, alpha exact; no performance claim'});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
