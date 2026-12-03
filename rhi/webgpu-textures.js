(function () {
  function mipLevelCountForSize(width, height) {
    return Math.floor(Math.log2(Math.max(width, height))) + 1;
  }

  function mipSizeAtLevel(width, height, level) {
    return [
      Math.max(1, Math.floor(width / (2 ** level))),
      Math.max(1, Math.floor(height / (2 ** level))),
    ];
  }

  function createTextureFromBitmap(device, bitmap, placeholder, format = 'rgba8unorm', flipY = false) {
    const texture = device.createTexture({
      size: bitmap ? [bitmap.width, bitmap.height] : [1, 1],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    if (bitmap) {
      device.queue.copyExternalImageToTexture(
        { source: bitmap, flipY },
        { texture },
        [bitmap.width, bitmap.height]
      );
    } else {
      device.queue.writeTexture(
        { texture },
        placeholder,
        { bytesPerRow: 4 },
        [1, 1]
      );
    }
    return texture;
  }

  function createLabMaterialTexture(device, bitmap, placeholder, format = 'rgba8unorm', flipY = false) {
    if (!bitmap) {
      return {
        texture: createTextureFromBitmap(device, null, placeholder, format),
        width: 1,
        height: 1,
        mipLevelCount: 1,
      };
    }
    const width = bitmap.width;
    const height = bitmap.height;
    const mipLevelCount = mipLevelCountForSize(width, height);
    const texture = device.createTexture({
      size: [width, height],
      mipLevelCount,
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture(
      { source: bitmap, flipY },
      { texture, mipLevel: 0 },
      [width, height]
    );
    return { texture, width, height, mipLevelCount };
  }

  const mipmapPipelines = new WeakMap();
  function ensureMipmapPipeline(device, format) {
    let formats = mipmapPipelines.get(device);
    if (!formats) { formats = new Map(); mipmapPipelines.set(device, formats); }
    if (!formats.has(format)) {
      const pending = createMipmapPipeline(device, format).catch(error => {
        formats.delete(format);
        throw error;
      });
      formats.set(format, pending);
    }
    return formats.get(format);
  }

  async function createMipmapPipeline(device, format) {
    const module = device.createShaderModule({
      label: 'lab-mipmap',
      code: window.EngineShaderChunks.webgpuMipmap.createMipmapWGSL(),
    });
    const bindGroupLayout = device.createBindGroupLayout({
      label: 'lab-mipmap-bgl',
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d', multisampled: false },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: 'filtering' },
        },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({
      label: 'lab-mipmap-layout',
      bindGroupLayouts: [bindGroupLayout],
    });
    const pipeline = await device.createRenderPipelineAsync({
      label: 'lab-mipmap-pipeline',
      layout: pipelineLayout,
      vertex: { module, entryPoint: 'vs_main' },
      fragment: {
        module,
        entryPoint: 'fs_main',
        targets: [{ format }],
      },
      primitive: { topology: 'triangle-list' },
    });
    const sampler = device.createSampler({
      label: 'lab-mipmap-sampler',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'nearest',
    });
    return { pipeline, bindGroupLayout, sampler };
  }

  const BMNG_TERRAIN_ACTIVE_LAYER = 0;
  const BMNG_PRIMARY_PHYSICAL_SCALE = 10;

  function bmngInactivePhysicalLayer(primaryPhysical) {
    const primary = Math.min(1, Math.max(0, primaryPhysical | 0));
    return 1 - primary;
  }

  function packBmngTerrainBlend(weight, primaryPhysical) {
    const primary = Math.min(1, Math.max(0, primaryPhysical | 0));
    return [weight + primary * BMNG_PRIMARY_PHYSICAL_SCALE, 0, 0, 0];
  }

  function bmngPrimaryPhysicalFromBlend(blend) {
    const x = blend?.[0] ?? 0;
    return Math.min(1, Math.max(0, Math.round(x / BMNG_PRIMARY_PHYSICAL_SCALE)));
  }

  async function generateLabMipChains(device, labTextures, format, {checkOpen=()=>{}}={}) {
    if(typeof checkOpen!=='function')throw TypeError('Mipmap lifetime check must be a function');
    checkOpen();
    const needsMips = labTextures.filter((entry) => entry.mipLevelCount > 1);
    if (!needsMips.length) return;

    const { pipeline, bindGroupLayout, sampler } = await ensureMipmapPipeline(device, format);
    checkOpen();
    const encoder = device.createCommandEncoder({ label: 'lab-mipmap-encoder' });
    for (const entry of needsMips) {
      const arrayLayer = entry.arrayLayer ?? 0;
      for (let level = 1; level < entry.mipLevelCount; level++) {
        const srcView = entry.texture.createView({
          dimension: '2d',
          baseMipLevel: level - 1,
          mipLevelCount: 1,
          baseArrayLayer: arrayLayer,
          arrayLayerCount: 1,
        });
        const dstView = entry.texture.createView({
          dimension: '2d',
          baseMipLevel: level,
          mipLevelCount: 1,
          baseArrayLayer: arrayLayer,
          arrayLayerCount: 1,
        });
        const [dstWidth, dstHeight] = mipSizeAtLevel(entry.width, entry.height, level);
        const bindGroup = device.createBindGroup({
          layout: bindGroupLayout,
          entries: [
            { binding: 0, resource: srcView },
            { binding: 1, resource: sampler },
          ],
        });
        const pass = encoder.beginRenderPass({
          label: `lab-mipmap-level-${level}`,
          colorAttachments: [{
            view: dstView,
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.setViewport(0, 0, dstWidth, dstHeight, 0, 1);
        pass.draw(3);
        pass.end();
      }
    }
    checkOpen();device.queue.submit([encoder.finish()]);
    if (typeof device.queue.onSubmittedWorkDone === 'function') {
      await device.queue.onSubmittedWorkDone();
    }
  }

  async function rasterizeSvg(blob,maxSize,signal) {
    if(typeof Image!=='function'||typeof document==='undefined'||typeof URL==='undefined'||typeof URL.createObjectURL!=='function')
      throw Error('SVG raster decode is unavailable');
    const objectURL=URL.createObjectURL(blob),image=new Image();
    try {
      await new Promise((resolve,reject)=>{
        const cleanup=()=>{image.onload=null;image.onerror=null;signal.removeEventListener('abort',stop);};
        const stop=()=>{cleanup();image.src='';reject(signal.reason);};
        image.onload=()=>{cleanup();resolve();};
        image.onerror=()=>{cleanup();reject(Error('SVG image decode failed'));};
        if(signal.aborted){stop();return;}
        signal.addEventListener('abort',stop,{once:true});image.src=objectURL;
      });
      signal.throwIfAborted();
      const width=image.naturalWidth,height=image.naturalHeight;
      if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw Error('SVG has no finite intrinsic dimensions');
      const scale=Math.min(1,maxSize/Math.max(width,height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
      const context=canvas.getContext('2d');if(!context)throw Error('SVG raster context unavailable');
      context.drawImage(image,0,0,canvas.width,canvas.height);
      // Canvas is an external-image GPU source too; preserve the bitmap owner's
      // close contract without requiring SVG support in createImageBitmap.
      canvas.close=()=>{canvas.width=1;canvas.height=1;};
      return canvas;
    } finally { URL.revokeObjectURL(objectURL); }
  }

  async function loadBitmap(device, limitBitmapForTexture, url, label, {signal,timeoutMs=120000,required=false}={}) {
    if (!url) return null;
    if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)throw RangeError('Texture load deadline');
    if(typeof required!=='boolean')throw TypeError('Required texture flag must be boolean');
    if(signal?.aborted)throw signal.reason;
    const controller=new AbortController();let timer,onAbort,stage='fetch';
    const progress=value=>{stage=value;console.info(`[WebGPU texture] ${label}: ${value}`);};
    const cancelled=new Promise((_,reject)=>{
      const stop=error=>{controller.abort(error);reject(error);};
      onAbort=()=>stop(signal.reason);
      signal?.addEventListener('abort',onAbort,{once:true});
      timer=setTimeout(()=>stop(Error(`${label} texture timed out during ${stage} (${timeoutMs}ms)`)),timeoutMs);
    });
    const checked=bitmap=>{
      if(controller.signal.aborted){bitmap?.close?.();throw controller.signal.reason;}
      return bitmap;
    };
    try {
      const work=(async()=>{
        progress('fetch');
        let blob;
        if(window.EngineStaticAssets?.loadBlob){
          blob=await window.EngineStaticAssets.loadBlob(url,{signal:controller.signal});checked();progress('body');
        }else{
          const response=await fetch(url,{signal:controller.signal});checked();
          if(response.ok===false){
            const error=Error(`${label} texture HTTP ${response.status}`);
            // Stop an unread/streaming error body before retiring its deadline.
            controller.abort(error);if(required)throw error;console.warn(`${label} texture failed to load:`,error);return null;
          }
          progress('body');blob=await response.blob();checked();
        }
        progress('decode');let bitmap;
        try { bitmap=checked(await createImageBitmap(blob)); }
        catch(error){
          if(controller.signal.aborted)throw error;
          if(blob.type?.split(';')[0].toLowerCase()!=='image/svg+xml'&&!/\.svg(?:[?#]|$)/i.test(url))throw error;
          progress('svg-raster');bitmap=checked(await rasterizeSvg(blob,device.limits.maxTextureDimension2D,controller.signal));
        }
        progress('resize');let resized;
        try{resized=await limitBitmapForTexture(bitmap,device.limits.maxTextureDimension2D,label);}
        catch(error){bitmap.close?.();throw error;}
        checked(resized);progress('ready');return resized;
      })();
      return await Promise.race([work,cancelled]);
    } catch (error) {
      if(controller.signal.aborted)throw error;
      if(required)throw Error(`${label} texture failed during ${stage}: ${url}`,{cause:error});
      console.warn(`${label} texture failed to load:`, error);
      return null;
    } finally {
      clearTimeout(timer);signal?.removeEventListener('abort',onAbort);
    }
  }

  function bmngTerrainArrayLayerCount(surfaceImagery) {
    return surfaceImagery ? 2 : 1;
  }

  function createTerrainTexture(device, surfaceImagery) {
    const size = surfaceImagery ? 1024 : 1;
    const arrayLayers = bmngTerrainArrayLayerCount(surfaceImagery);
    const texture = device.createTexture({
      size: [size, size, arrayLayers],
      mipLevelCount: surfaceImagery ? 11 : undefined,
      format: 'rgba8unorm-srgb',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const terrainPlaceholder = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      terrainPlaceholder[i * 4 + 0] = 128;
      terrainPlaceholder[i * 4 + 1] = 128;
      terrainPlaceholder[i * 4 + 2] = 255;
      terrainPlaceholder[i * 4 + 3] = 255;
    }
    device.queue.writeTexture(
      { texture, origin: { x: 0, y: 0, z: BMNG_TERRAIN_ACTIVE_LAYER } },
      terrainPlaceholder,
      { bytesPerRow: size * 4 },
      [size, size]
    );
    if (arrayLayers > 1) {
      device.queue.writeTexture(
        { texture, origin: { x: 0, y: 0, z: 1 } },
        terrainPlaceholder,
        { bytesPerRow: size * 4 },
        [size, size]
      );
    }
    return texture;
  }

  async function createWebGPUSceneTextures(device, options) {
    const {
      groundTextureURL,
      nightTextureURL,
      labTextureURLs = {},
      characterTextureURLs = {},
      limitBitmapForTexture,
      onStage,
      signal,
      surfaceImagery = false,
      bmngAtomicInactiveLayerUpload = false,
    } = options;
    if (typeof surfaceImagery !== 'boolean') throw TypeError('surfaceImagery must be boolean');
    if (typeof bmngAtomicInactiveLayerUpload !== 'boolean') throw TypeError('bmngAtomicInactiveLayerUpload must be boolean');
    const sampler = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      maxAnisotropy: 8,
    });
    const loaded = await Promise.allSettled([
      loadBitmap(device, limitBitmapForTexture, groundTextureURL, 'Ground',{signal}),
      loadBitmap(device, limitBitmapForTexture, nightTextureURL, 'Night',{signal}),
      loadBitmap(device, limitBitmapForTexture, labTextureURLs.floor, 'LabFloor',{signal}),
      loadBitmap(device, limitBitmapForTexture, labTextureURLs.wall, 'LabWall',{signal}),
      loadBitmap(device, limitBitmapForTexture, labTextureURLs.ceiling || labTextureURLs.wall, 'LabCeiling',{signal}),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.color, 'CharacterColor',{signal}),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.normal, 'CharacterNormal',{signal}),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.metallic, 'CharacterMetallic',{signal}),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.roughness, 'CharacterRoughness',{signal}),
    ]);
    const failed=loaded.find(result=>result.status==='rejected');
    if(failed||signal?.aborted){
      for(const result of loaded)if(result.status==='fulfilled')result.value?.close?.();
      if(failed)throw failed.reason;
      throw signal.reason;
    }
    const [groundBitmap,nightBitmap,labFloorBitmap,labWallBitmap,labCeilingBitmap,
      charColorBitmap,charNormalBitmap,charMetallicBitmap,charRoughBitmap]=loaded.map(result=>result.value);
    onStage?.('Uploading textures');
    const groundTexture = createTextureFromBitmap(device, groundBitmap, new Uint8Array([92, 88, 82, 255]), 'rgba8unorm-srgb');
    const nightTexture = createTextureFromBitmap(device, nightBitmap, new Uint8Array([0, 0, 0, 255]));
    const labFloor = createLabMaterialTexture(device, labFloorBitmap, new Uint8Array([92, 88, 82, 255]));
    const labWall = createLabMaterialTexture(device, labWallBitmap, new Uint8Array([235, 235, 238, 255]));
    const labCeiling = createLabMaterialTexture(device, labCeilingBitmap, new Uint8Array([250, 250, 252, 255]));
    await generateLabMipChains(device, [labFloor, labWall, labCeiling], 'rgba8unorm');
    const labFloorTexture = labFloor.texture;
    const labWallTexture = labWall.texture;
    const labCeilingTexture = labCeiling.texture;
    const characterColorTexture = createTextureFromBitmap(
      device,
      charColorBitmap,
      new Uint8Array([140, 140, 140, 255]),
      'rgba8unorm-srgb',
      true,
    );
    const characterNormalTexture = createTextureFromBitmap(device, charNormalBitmap, new Uint8Array([128, 128, 255, 255]), 'rgba8unorm', true);
    const characterMetallicTexture = createTextureFromBitmap(device, charMetallicBitmap, new Uint8Array([0, 0, 0, 255]), 'rgba8unorm', true);
    const characterRoughnessTexture = createTextureFromBitmap(device, charRoughBitmap, new Uint8Array([200, 200, 200, 255]), 'rgba8unorm', true);
    const terrainTexture = createTerrainTexture(device, surfaceImagery);
    const terrainTileUniform = [0, 0, 0, 0];
    const bmngTerrainBlendUniform = [0, 0, 0, 0];
    const bmngTerrainSecondaryBoundsUniform = [0, 0, 0, 0];
    let bmngPrimaryPhysicalLayer = 0;
    let imageryDisposed = false;
    let imageryGeneration = 0;
    let imageryUploadSerial = Promise.resolve();

    function resetBmngImageryPublication() {
      bmngPrimaryPhysicalLayer = 0;
      terrainTileUniform.fill(0);
      bmngTerrainBlendUniform.fill(0);
      bmngTerrainSecondaryBoundsUniform.fill(0);
    }

    function publishBmngImageryPrimary(tile, primaryPhysical) {
      terrainTileUniform.splice(0, 4, tile[0], tile[1], tile[2], tile[3]);
      bmngPrimaryPhysicalLayer = primaryPhysical;
      const packed = packBmngTerrainBlend(0, primaryPhysical);
      bmngTerrainBlendUniform.splice(0, 4, packed[0], packed[1], packed[2], packed[3]);
      bmngTerrainSecondaryBoundsUniform.fill(0);
    }

    async function performSurfaceImageryUpload(sample, generation) {
      if (imageryDisposed || signal?.aborted) throw Error('Planet imagery target disposed');
      const checkOpen = () => {
        if (imageryDisposed || signal?.aborted || generation !== imageryGeneration) throw Error('Planet imagery upload superseded');
      };
      const atomicInactive = bmngAtomicInactiveLayerUpload && bmngTerrainArrayLayerCount(surfaceImagery) >= 2;
      if (!sample?.image || !sample.bounds) {
        if (atomicInactive) checkOpen();
        resetBmngImageryPublication();
        return;
      }
      const { latMin, latMax, lonMin, lonMax } = sample.bounds;
      if (!surfaceImagery || sample.kind !== 'satellite-imagery' || sample.image.width !== 1024 || sample.image.height !== 1024
        || ![latMin, latMax, lonMin, lonMax].every(Number.isFinite)
        || !(latMin >= -90 && latMax <= 90 && latMin < latMax && lonMin >= -180 && lonMax <= 360 && lonMin < lonMax && lonMax - lonMin <= 360)) {
        throw TypeError('Planet imagery dimensions/geographic bounds');
      }
      const tile = [latMax, lonMin, lonMax, latMin];
      if (!atomicInactive) {
        terrainTileUniform.fill(0);
        device.queue.copyExternalImageToTexture(
          { source: sample.image },
          { texture: terrainTexture, origin: { x: 0, y: 0, z: BMNG_TERRAIN_ACTIVE_LAYER } },
          [1024, 1024],
        );
        await generateLabMipChains(
          device,
          [{ texture: terrainTexture, width: 1024, height: 1024, mipLevelCount: 11, arrayLayer: BMNG_TERRAIN_ACTIVE_LAYER }],
          'rgba8unorm-srgb',
          { checkOpen },
        );
        checkOpen();
        publishBmngImageryPrimary(tile, 0);
        return;
      }
      const inactiveLayer = bmngInactivePhysicalLayer(bmngPrimaryPhysicalLayer);
      device.queue.copyExternalImageToTexture(
        { source: sample.image },
        { texture: terrainTexture, origin: { x: 0, y: 0, z: inactiveLayer } },
        [1024, 1024],
      );
      await generateLabMipChains(
        device,
        [{ texture: terrainTexture, width: 1024, height: 1024, mipLevelCount: 11, arrayLayer: inactiveLayer }],
        'rgba8unorm-srgb',
        { checkOpen },
      );
      checkOpen();
      publishBmngImageryPrimary(tile, inactiveLayer);
    }

    function updateSurfaceImagery(sample) {
      const generation = ++imageryGeneration;
      if (!bmngAtomicInactiveLayerUpload || bmngTerrainArrayLayerCount(surfaceImagery) < 2) {
        return performSurfaceImageryUpload(sample, generation);
      }
      const queued = imageryUploadSerial.then(() => performSurfaceImageryUpload(sample, generation));
      imageryUploadSerial = queued.catch(() => { /* keep serial chain alive after failure */ });
      return queued;
    }

    return {
      sampler,
      groundTexture,
      nightTexture,
      terrainTexture,
      groundTextureView: groundTexture.createView(),
      nightTextureView: nightTexture.createView(),
      labFloorView: labFloorTexture.createView(),
      labWallView: labWallTexture.createView(),
      labCeilingView: labCeilingTexture.createView(),
      terrainTextureView: terrainTexture.createView({ dimension: '2d-array' }),
      characterColorView: characterColorTexture.createView(),
      characterNormalView: characterNormalTexture.createView(),
      characterMetallicView: characterMetallicTexture.createView(),
      characterRoughnessView: characterRoughnessTexture.createView(),
      terrainTileUniform,
      bmngTerrainBlendUniform,
      bmngTerrainSecondaryBoundsUniform,
      bmngPrimaryPhysicalLayer: () => bmngPrimaryPhysicalLayer,
      updateSurfaceImagery,
      dispose() {
        imageryDisposed = true;
        imageryGeneration++;
        groundTexture.destroy();
        nightTexture.destroy();
        labFloorTexture.destroy();
        labWallTexture.destroy();
        labCeilingTexture.destroy();
        terrainTexture.destroy();
        characterColorTexture.destroy();
        characterNormalTexture.destroy();
        characterMetallicTexture.destroy();
        characterRoughnessTexture.destroy();
      },
    };
  }

  window.EngineWebGPUTextures = {
    BMNG_PRIMARY_PHYSICAL_SCALE,
    BMNG_TERRAIN_ACTIVE_LAYER,
    bmngInactivePhysicalLayer,
    packBmngTerrainBlend,
    bmngPrimaryPhysicalFromBlend,
    createWebGPUSceneTextures,
    loadBitmap,
    createMipmappedTexture: createLabMaterialTexture,
    generateMipChains: generateLabMipChains,
  };
})();
