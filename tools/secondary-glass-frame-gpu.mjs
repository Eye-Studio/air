import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withApertureLensState} from '../shaders/webgpu/aperture-lens-state.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {useSecondaryPathAtmosphere} from '../shaders/webgpu/secondary-path-atmosphere.mjs';
import {createApertureGlassFixture} from './helpers/aperture-glass-fixture.mjs';
import {assertGpuBufferEqual} from './helpers/gpu-buffer-equality.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):Buffer.isBuffer(value)?value:ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  };
  const evidence=new URL('../docs/evidence/aperture-frame-20261107/',import.meta.url);
  const prior=JSON.parse(await readFile(new URL('index.json',evidence)));
  const input=async name=>{
    const pin=prior.artifacts[name];assert.ok(pin,name);const stored=await readFile(new URL(pin.file,evidence));
    assert.equal(sha(stored),pin.storedSha256);const bytes=pin.compressed?gunzipSync(stored):stored;
    assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);await save('input-'+name,bytes);return bytes;
  };
  const uniform=await input('scene-uniform.bin'),spheres=await input('scene-spheres.bin'),boxes=await input('scene-boxes.bin');
  const offsets=JSON.parse(await readFile(new URL('../docs/evidence/aperture-visibility-20261107/gpu/report.json',import.meta.url))).fieldOffsets;
  const set=(field,values)=>values.forEach((value,i)=>uniform.writeFloatLE(value,offsets[field]+i*4));
  const bodyRadius=6371000,qaAltitude=2000,majorRadius=bodyRadius+qaAltitude;
  set('bodyCenterRadius',[0,-124.8,-majorRadius,Math.hypot(majorRadius,124.8)-bodyRadius]);
  uniform.writeFloatLE(bodyRadius,offsets.characterParams+4);
  set('orbitalFrame',[0,1,0,124.8]);set('orbitalDetail',[50,24,0,0]);
  set('flags0',[1,0,0,1]);uniform.writeFloatLE(1,offsets.flags1+8);uniform.writeFloatLE(100,offsets.params0);
  set('atmosphereParams',[1,.00465,1,1]);set('atmosphereColor',[1,0,0,0]);set('sunDirIntensity',[0,0,1,36]);
  for(const [i,values]of [[0,[-3,0,18,3]],[1,[4,2,25,5]],[2,[-12,7,40,6]]]){
    values.forEach((v,c)=>spheres.writeFloatLE(v,(i*16+c)*4));spheres.writeFloatLE(0,(i*16+7)*4);spheres.writeFloatLE(2,(i*16+9)*4);
  }
  await save('scene-uniform.bin',uniform);await save('scene-spheres.bin',spheres);await save('scene-boxes.bin',boxes);
  const raw=await loadRayTransport('glass');
  const runtime=raw.manifest.createRuntimeRaySourceProvider(raw.ray);
  const qaRay={...runtime,createRayIntersectionsWGSL(options){
    const source=runtime.createRayIntersectionsWGSL(options);
    const fn=raw.builder.functionRange(source,'orbitalRingMajorRadius').text;
    assert.equal(fn.split('return uGravityBodyRadius() + 200000.0;').length,2);
    return source.replace(fn,fn.replace('200000.0',qaAltitude+'.0'));
  }};
  const h=withApertureLensState({...raw,ray:qaRay});
  const params={maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:false,cloudTransport:false,primarySkyDeferred:false};
  const graph=h.manifest.buildGlassTransportWGSL(h.ray,params),layouts=graph.manifest.layouts;
  const offset=(type,name)=>{const member=layouts[type].members.find(m=>m.name===name);assert.ok(member,type+'.'+name);return member.offset;};
  const W=96,H=64,sequence={sampleIndex:0,count:4,seed:0,enabled:true};
  await save('fixture.json',{width:W,height:H,params,sequence,layouts,bodyRadius,qaAltitude,
    domain:'Authored test torus inside Earth air, NOT production orbital altitude; canonical intersection formulas unchanged'});
  for(const path of ['tools/secondary-glass-frame-gpu.mjs','tools/helpers/aperture-glass-fixture.mjs',
    'shaders/webgpu/aperture-lens-glass.mjs','shaders/webgpu/secondary-sky-origin.mjs','shaders/webgpu/secondary-path-atmosphere.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],results={};let compiles;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:7}}),resources=[],own=x=>(resources.push(x),x);
    let closing=false;const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
      const sceneBuffers=new Map([[1,buffer(spheres,storage)],[6,buffer(boxes,storage)]]);
      for(const binding of [7,12,16,17])sceneBuffers.set(binding,buffer(await input('scene-binding'+binding+'.bin'),storage));
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:dummy},await input('dummy-texture.bin'),{bytesPerRow:4},[1,1]);
      const fixture=await createApertureGlassFixture({device,h,params,width:W,height:H,sceneBuffers,uniform,dummy,
        sampler:device.createSampler({minFilter:'linear',magFilter:'linear'}),own,save,
        glassVariants:{original:null,corrected:source=>useSecondaryPathAtmosphere(useSecondarySkyOrigins(source,h.builder.functionRange),h.builder.functionRange)}});
      compiles=fixture.compileMs;
      const imageRead=buffer(W*H*8,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const recordRead=buffer(fixture.recordBytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const mapped=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
      let encoder=device.createCommandEncoder();fixture.encodePrimary(encoder,sequence);device.queue.submit([encoder.finish()]);
      for(const name of ['original','corrected']){
        encoder=device.createCommandEncoder();fixture.encodeGlass(encoder,{name,sequence});
        encoder.copyTextureToBuffer({texture:fixture.target},{buffer:imageRead,bytesPerRow:W*8},[W,H]);
        encoder.copyBufferToBuffer(fixture.recordBuffer,0,recordRead,0,fixture.recordBytes);device.queue.submit([encoder.finish()]);
        results[name]={image:await mapped(imageRead),records:await mapped(recordRead)};
        await save(name+'-hdr.bin',results[name].image);await save(name+'-records.bin',results[name].records);
      }
      let glassPixels=0,changedRgb=0,skyLegs=0,finiteLegs=0;
      for(let p=0;p<W*H;p++){
        const base=p*fixture.recordBytes/(W*H),a=results.original.records,b=results.corrected.records;
        for(let c=0;c<4;c++){
          const value=decodeHalf(results.corrected.image.readUInt16LE(p*8+c*2));assert.ok(Number.isFinite(value));
          if(c<3&&results.original.image.readUInt16LE(p*8+c*2)!==results.corrected.image.readUInt16LE(p*8+c*2))changedRgb++;
          if(c===3)assert.equal(results.original.image.readUInt16LE(p*8+6),results.corrected.image.readUInt16LE(p*8+6));
        }
        if(a.readFloatLE(base+offset('GlassStagePixel','isGlass'))<.5)continue;glassPixels++;
        assertGpuBufferEqual(a.subarray(base,base+layouts.GlassStagePixel.stride),b.subarray(base,base+layouts.GlassStagePixel.stride),'Glass primary/leg geometry');
        const count=a.readFloatLE(base+offset('GlassStagePixel','legCount'));
        for(let l=0;l<count;l++){
          const parent=base+offset('GlassCompactPixel','parents')+l*layouts.GlassCompactParent.stride;
          const leaf=parent+offset('GlassCompactParent','leaf');
          assertGpuBufferEqual(a.subarray(parent,parent+8),b.subarray(parent,parent+8),'Glass finite path/skip metadata');
          assertGpuBufferEqual(a.subarray(leaf,leaf+offset('GlassContinuationLeaf','color')),
            b.subarray(leaf,leaf+offset('GlassContinuationLeaf','color')),'Glass resolved geometry');
          const t=a.readFloatLE(leaf+offset('GlassContinuationLeaf','hit'));if(t<0)skyLegs++;else finiteLegs++;
        }
      }
      assert.ok(glassPixels>100&&skyLegs>0&&finiteLegs>0&&changedRgb>100,JSON.stringify({glassPixels,skyLegs,finiteLegs,changedRgb}));
      await save('witnesses.json',{glassPixels,skyLegs,finiteLegs,changedRgb});
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    }finally{await device.queue.onSubmittedWorkDone();resources.reverse().forEach(x=>x.destroy());closing=true;device.destroy();await lost;}
  });
  await save('report.json',{passed:true,errors,compiles,pins,scope:'Authored 2km Earth-air torus primary plus five-stage optical Glass, corrected secondary origins and finite air; NOT production orbit, lake water, point terrain or FPS acceptance'});
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:180000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
