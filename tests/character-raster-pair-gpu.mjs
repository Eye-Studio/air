import '../shaders/webgpu/ray-header.js';
import '../shaders/webgpu/character.js';
import '../rhi/character-pass.js';
import { createCharacterSkinPoseOwner, readCharacterSkinPose } from '../rhi/character-skin-pose.mjs';
import { compareRasterBanks as compare } from '../tools/character-raster-pair-analysis.mjs';
import { decodeCharacterRasterPairFixture } from '../tools/character-raster-pair-codec.mjs';
import { retireRasterPair, withRasterBitmap } from './helpers/character-raster-pair-retirement.mjs';

window.EngineCharacterSkinPose = { read: readCharacterSkinPose };
const require = (value, message) => { if (!value) throw Error(message); };
const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), v => v.toString(16).padStart(2, '0')).join('');
function base64(bytes) { let text = ''; for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384)); return btoa(text); }
const projection = aspect => { const f = 1 / Math.tan(Math.PI / 6), n = .01, z = 100; return Float32Array.from([f/aspect,0,0,0,0,-f,0,0,0,0,z/(n-z),-1,0,0,z*n/(n-z),0]); };

export async function runCharacterRasterPair(fixture, status = () => {}) {
  fixture = decodeCharacterRasterPairFixture(fixture);
  require(navigator.gpu, 'WebGPU required');
  const adapter = await navigator.gpu.requestAdapter(); require(adapter, 'WebGPU adapter required');
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBuffersPerShaderStage: 5 } });
  const resources = [], errors = [], rows = [], vertexBanks = {}; let owner, cpu, gpu, currentEncoder, receipt, activeSkin = false;
  let retiring = false, caughtFailure = false;
  device.addEventListener('uncapturederror', e => errors.push(e.error.message));
  device.lost.then(info => { if (!retiring) errors.push('Device lost: ' + info.message); });
  device.pushErrorScope('validation');
  const own = value => (resources.push(value), value);
  try {
    status('Preparing production skin/raster owners');
    owner = await createCharacterSkinPoseOwner(device);
    cpu = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba16float', { proOnly: true });
    gpu = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba16float', { proOnly: true, gpuSkinning: true });
    const materialViews = {};
    for (const name of ['color', 'normal', 'metallic', 'roughness']) {
      const response = await fetch('/assets/character/textures/' + fixture.textures[name]); require(response.ok, 'Missing authored texture ' + name);
      const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none' });
      const texture = withRasterBitmap(bitmap, () => {
        const result = own(device.createTexture({ size: [bitmap.width, bitmap.height], format: name === 'color' ? 'rgba8unorm-srgb' : 'rgba8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }));
        device.queue.copyExternalImageToTexture({ source: bitmap, flipY: fixture.textures.flipY }, { texture: result }, [bitmap.width, bitmap.height]);
        return result;
      });
      materialViews[name] = texture.createView();
    }
    const width = 128, height = 128;
    const makeTexture = (format, usage = 0) => own(device.createTexture({ size: [width,height], format,
      usage: usage | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }));
    const scene = makeTexture('rgba16float'), focus = makeTexture('rgba16float');
    const sceneWords = new Uint16Array(width*height*4);
    for (let i=0;i<sceneWords.length;i+=4) sceneWords.set([0x3400,0x3800,0x3c00,0x3c00],i);
    device.queue.writeTexture({texture:scene},sceneWords,{bytesPerRow:width*8},[width,height]);
    const setFocus = (occlusion, layout) => {
      const words = new Uint16Array(width*height*4);
      const eyeWidth = layout==='stereo'?width/2:width;
      for(let y=0;y<height;y++)for(let x=0;x<width;x++) words[(y*width+x)*4+1] = occlusion && x%eyeWidth < eyeWidth/2 && y>=58 && y<71 ? 0x4000 : 0x4800;
      device.queue.writeTexture({texture:focus},words,{bytesPerRow:width*8},[width,height]);
    };
    for (const pass of [cpu,gpu]) { pass.setTextureViews(materialViews); pass.setSceneReflectionView(scene.createView()); pass.setSceneDepthView(focus.createView()); }
    const source = fixture.source;
    const mesh = { ...fixture.mesh, indices: Uint32Array.from(fixture.mesh.indices), uvs: Float32Array.from(fixture.mesh.uvs) };
    await cpu.uploadMesh(mesh); await gpu.uploadMesh(mesh);
    const formats = ['rgba16float','rgba32float','rgba16float'], targets = formats.map(format => makeTexture(format));
    const depth = makeTexture('depth32float');
    const readbacks = formats.map((format,i) => { const row=width*(i===1?16:8); return { row, buffer:own(device.createBuffer({size:row*height,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})) }; });
    const statusRead = own(device.createBuffer({size:4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
    const vertexRead = own(device.createBuffer({size:mesh.vertexCount*24,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
    const poison = own(device.createBuffer({size:width*height*16,usage:GPUBufferUsage.COPY_SRC,mappedAtCreation:true}));
    new Uint32Array(poison.getMappedRange()).fill(0x7fc00000); poison.unmap();
    async function render(frame, layout, arm, control = null, occlusion = true) {
      setFocus(occlusion,layout); const encoder = device.createCommandEncoder(); currentEncoder = encoder;
      const pass = arm === 'cpu' ? cpu : gpu; pass.beginFrame();
      const previousPositions = Float32Array.from(control==='previous-stream'?frame.positions:frame.previousPositions);
      let publication, skin;
      if (arm === 'gpu') {
        const pose = { ...frame.pose, vertexCount: mesh.vertexCount };
        if (control === 'current') { pose.matrixWorld = [...pose.matrixWorld]; pose.matrixWorld[12] += .25; }
        publication = owner.encode(encoder, { source, pose, previousPositions });
        activeSkin=true; skin = readCharacterSkinPose(publication,{device,encoder});
      }
      const views = targets.map(t=>t.createView());
      const clear = encoder.beginRenderPass({colorAttachments:views.map((view,i)=>({view,loadOp:'clear',storeOp:'store',clearValue:i===1?{r:0,g:0,b:0,a:-1}:{r:0,g:0,b:0,a:0}}))}); clear.end();
      const eyes = layout === 'mono' ? [0] : [-.032,.032], eyeWidth=width/eyes.length;
      for(let eye=0;eye<eyes.length;eye++) {
        const model = Float32Array.from(frame.modelMatrix), previousModel=Float32Array.from(frame.previousModelMatrix);
        model[12]-=eyes[eye]; previousModel[12]-=eyes[eye]-.01;
        model[13]-=.9; previousModel[13]-=.9;
        if(control==='previous') previousModel[12]+=.25;
        const draw = {positions:Float32Array.from(frame.positions),normals:Float32Array.from(frame.normals),uvs:mesh.uvs,
          prevPositions:previousPositions,modelMatrix:model,prevModelMatrix:previousModel,
          viewProjMatrix:projection(eyeWidth/height),prevViewProjMatrix:projection(eyeWidth/height),motionValid:true,
          ...(publication?{gpuSkinPublication:publication}:{})};
        pass.draw(encoder,null,null,draw,{x:eye*eyeWidth,y:0,width:eyeWidth,height},
          {sunDir:{x:.3,y:.8,z:.5},sunIntensity:10,sunShadow:1,ambient:.3,exposure:1,sceneExposure:1,focusDist:4},null,
          {fxColorView:views[0],gbufHit0View:views[1],gbufHit2View:views[2],characterDepthView:depth.createView()});
      }
      for(let i=0;i<3;i++) { const r=readbacks[i];encoder.copyBufferToBuffer(poison,0,r.buffer,0,r.buffer.size);encoder.copyTextureToBuffer({texture:targets[i]},{buffer:r.buffer,bytesPerRow:r.row},[width,height]); }
      if(skin) {encoder.copyBufferToBuffer(skin.status,0,statusRead,0,4);
        encoder.copyBufferToBuffer(skin.positions,0,vertexRead,0,mesh.vertexCount*12);
        encoder.copyBufferToBuffer(skin.normals,0,vertexRead,mesh.vertexCount*12,mesh.vertexCount*12);}
      device.queue.submit([encoder.finish()]); if(publication) {owner.afterSubmit(encoder);activeSkin=false;}pass.afterSubmit(encoder);currentEncoder=null;
      await device.queue.onSubmittedWorkDone();
      let statusWord=null;
      let vertexKey=null;
      if(skin) { await statusRead.mapAsync(GPUMapMode.READ);statusWord=new Uint32Array(statusRead.getMappedRange())[0];statusRead.unmap();require(statusWord===0,'Skin status rejected actual authored pose');
        await vertexRead.mapAsync(GPUMapMode.READ);const bytes=new Uint8Array(vertexRead.getMappedRange().slice(0));vertexRead.unmap();
        vertexKey=await sha(bytes);if(!vertexBanks[vertexKey])vertexBanks[vertexKey]={base64:base64(bytes),sha256:vertexKey,vertices:mesh.vertexCount};}
      const banks=[];
      for(let i=0;i<3;i++) { const b=readbacks[i].buffer;await b.mapAsync(GPUMapMode.READ);const bytes=new Uint8Array(b.getMappedRange().slice(0));b.unmap();banks.push({format:formats[i],bytes}); }
      return {banks,statusWord,vertexKey};
    }
    for(const layout of ['mono','stereo']) for(const frame of fixture.cases) {
      status(layout+' / '+frame.name);
      const reference=await render(frame,layout,'cpu'), candidate=await render(frame,layout,'gpu'),fallback=await render(frame,layout,'fallback');
      const vertexRaw=Uint8Array.from(atob(vertexBanks[candidate.vertexKey].base64),c=>c.charCodeAt(0));
      const sharedFrame={...frame,positions:new Float32Array(vertexRaw.buffer,0,mesh.vertexCount*3),
        normals:new Float32Array(vertexRaw.buffer,mesh.vertexCount*12,mesh.vertexCount*3)};
      const sharedCpu=await render(sharedFrame,layout,'cpu');
      const eyes=layout==='stereo'?2:1;
      const parity=compare(reference.banks,candidate.banks,width,height,eyes),recovered=compare(reference.banks,fallback.banks,width,height,eyes);
      rows.push({layout,name:frame.name,parity,fallback:recovered,status:candidate.statusWord,vertexKey:candidate.vertexKey,
        sharedStreamInputKey:candidate.vertexKey,sharedStream:compare(candidate.banks,sharedCpu.banks,width,height,eyes),
        sharedStreamCpuOutputs:await Promise.all(sharedCpu.banks.map(async bank=>({format:bank.format,sha256:await sha(bank.bytes),base64:base64(bank.bytes)}))),
        outputs:await Promise.all([reference,candidate,fallback].map(async result=>Promise.all(result.banks.map(async bank=>({format:bank.format,sha256:await sha(bank.bytes),base64:base64(bank.bytes)})))))});
      if(frame.name===fixture.cases[2].name && layout==='stereo') {
        for(const control of ['current','previous','previous-stream']) { const changed=await render(frame,layout,'gpu',control); const comparison=compare(reference.banks,changed.banks,width,height,2);rows.push({layout,name:frame.name,control,comparison,vertexKey:changed.vertexKey,
          outputs:await Promise.all(changed.banks.map(async bank=>({format:bank.format,sha256:await sha(bank.bytes),base64:base64(bank.bytes)})))}); }
        const unoccluded=await render(frame,layout,'cpu',null,false);
        const geometry=bytes=>{const f=new Float32Array(bytes.buffer);let n=0;for(let i=3;i<f.length;i+=4)n+=Number(f[i]>0);return n;};
        rows.push({layout,name:frame.name,occlusionWitness:geometry(unoccluded.banks[1].bytes)-geometry(reference.banks[1].bytes),
          occlusionGeometry:await Promise.all(unoccluded.banks.map(async bank=>({format:bank.format,sha256:await sha(bank.bytes),base64:base64(bank.bytes)})))});
      }
    }
    const validation=await device.popErrorScope(); if(validation)errors.push(validation.message);
    receipt={width,height,vertices:mesh.vertexCount,triangles:mesh.indexCount/3,rows,vertexBanks,errors,
      adapter:{vendor:adapter.info?.vendor,architecture:adapter.info?.architecture},
      scope:'Authored production raster HDR/normal/depth/motion CPU/GPU pair; not world transport/shadow/reflection/FPS or default acceptance'};
    return receipt;
  } catch(error) { caughtFailure=true; throw error;
  } finally {
    retiring=true;
    try { await retireRasterPair({owner,cpu,gpu,device,resources,encoder:currentEncoder,activeSkin}); }
    catch(error) { if(!caughtFailure) throw error; console.warn('Raster pair cleanup also failed',error); }
    if(receipt)receipt.retirement={ownedDestroyed:true,deviceDestroyed:true};
  }
}
