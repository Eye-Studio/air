(function () {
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

  async function loadBitmap(device, limitBitmapForTexture, url, label) {
    if (!url) return null;
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      let bitmap = await createImageBitmap(blob);
      bitmap = await limitBitmapForTexture(
        bitmap,
        device.limits.maxTextureDimension2D,
        label
      );
      return bitmap;
    } catch (error) {
      console.warn(`${label} texture failed to load:`, error);
      return null;
    }
  }

  function createTerrainTexture(device) {
    const texture = device.createTexture({
      size: [256, 256],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const terrainPlaceholder = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < 256 * 256; i++) {
      terrainPlaceholder[i * 4 + 0] = 128;
      terrainPlaceholder[i * 4 + 1] = 128;
      terrainPlaceholder[i * 4 + 2] = 255;
      terrainPlaceholder[i * 4 + 3] = 255;
    }
    device.queue.writeTexture(
      { texture },
      terrainPlaceholder,
      { bytesPerRow: 256 * 4 },
      [256, 256]
    );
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
    } = options;
    const sampler = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      maxAnisotropy: 8,
    });
    const [
      groundBitmap,
      nightBitmap,
      labFloorBitmap,
      labWallBitmap,
      labCeilingBitmap,
      charColorBitmap,
      charNormalBitmap,
      charMetallicBitmap,
      charRoughBitmap,
    ] = await Promise.all([
      loadBitmap(device, limitBitmapForTexture, groundTextureURL, 'Ground'),
      loadBitmap(device, limitBitmapForTexture, nightTextureURL, 'Night'),
      loadBitmap(device, limitBitmapForTexture, labTextureURLs.floor, 'LabFloor'),
      loadBitmap(device, limitBitmapForTexture, labTextureURLs.wall, 'LabWall'),
      loadBitmap(device, limitBitmapForTexture, labTextureURLs.ceiling || labTextureURLs.wall, 'LabCeiling'),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.color, 'CharacterColor'),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.normal, 'CharacterNormal'),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.metallic, 'CharacterMetallic'),
      loadBitmap(device, limitBitmapForTexture, characterTextureURLs.roughness, 'CharacterRoughness'),
    ]);
    onStage?.('Uploading textures');
    const groundTexture = createTextureFromBitmap(device, groundBitmap, new Uint8Array([92, 88, 82, 255]));
    const nightTexture = createTextureFromBitmap(device, nightBitmap, new Uint8Array([0, 0, 0, 255]));
    const labFloorTexture = createTextureFromBitmap(device, labFloorBitmap, new Uint8Array([92, 88, 82, 255]));
    const labWallTexture = createTextureFromBitmap(device, labWallBitmap, new Uint8Array([235, 235, 238, 255]));
    const labCeilingTexture = createTextureFromBitmap(device, labCeilingBitmap, new Uint8Array([250, 250, 252, 255]));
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
    const terrainTexture = createTerrainTexture(device);
    const terrainTileUniform = [0, 0, 0, 0];

    function updateTerrainTile(sample) {
      if (!sample?.image || !sample.bounds) {
        terrainTileUniform[0] = 0;
        terrainTileUniform[1] = 0;
        terrainTileUniform[2] = 0;
        terrainTileUniform[3] = 0;
        return;
      }
      const width = sample.image.width || 256;
      const height = sample.image.height || 256;
      if (width !== 256 || height !== 256) {
        console.warn(`Terrain tile ${width}x${height} is not 256x256; skipping dynamic terrain texture.`);
        terrainTileUniform[0] = 0;
        terrainTileUniform[1] = 0;
        terrainTileUniform[2] = 0;
        terrainTileUniform[3] = 0;
        return;
      }
      device.queue.copyExternalImageToTexture(
        { source: sample.image },
        { texture: terrainTexture },
        [256, 256]
      );
      terrainTileUniform[0] = sample.bounds.latMax;
      terrainTileUniform[1] = sample.bounds.lonMin;
      terrainTileUniform[2] = sample.bounds.lonMax;
      terrainTileUniform[3] = sample.bounds.latMin;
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
      terrainTextureView: terrainTexture.createView(),
      characterColorView: characterColorTexture.createView(),
      characterNormalView: characterNormalTexture.createView(),
      characterMetallicView: characterMetallicTexture.createView(),
      characterRoughnessView: characterRoughnessTexture.createView(),
      terrainTileUniform,
      updateTerrainTile,
      dispose() {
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

  window.EngineWebGPUTextures = { createWebGPUSceneTextures };
})();
