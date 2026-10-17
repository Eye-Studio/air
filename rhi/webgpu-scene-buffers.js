(function () {
  const MAX_SHADOW_CAPSULES = 24;
  const FLOATS_PER_SHADOW_CAPSULE = 8;
  const SHADOW_BVH_FLOAT_CAPACITY = (16 * 1024 * 1024) / Float32Array.BYTES_PER_ELEMENT;

  function getRayLodConfig() {
    return window.EngineCharacterRayLod || { MAX_TRIS: 4096, FLOATS_PER_TRI: 16 };
  }

  function getTerrainPacketApi() {
    const api = window.EngineTerrainGpuPacket;
    if (!api || typeof api.pack !== 'function' || typeof api.createUploadState !== 'function') {
      throw new Error('EngineWebGPUSceneBuffers: EngineTerrainGpuPacket required');
    }
    return api;
  }

  function getWaterPacketApi() {
    const api = window.EngineWaterGpuPacket;
    if (!api || typeof api.pack !== 'function') {
      throw new Error('EngineWebGPUSceneBuffers: EngineWaterGpuPacket required');
    }
    return api;
  }

  function createWebGPUSceneBuffers(device, { maxSpheres, maxBoxes = 32, maxLineLights = 8, waterFlow = false }) {
    if (typeof waterFlow !== 'boolean') throw new TypeError('waterFlow must be boolean');
    const flowApi = waterFlow ? window.EngineWaterFlowPacket : null;
    if (waterFlow && (!flowApi || typeof flowApi.append !== 'function'
      || !Number.isSafeInteger(flowApi.CAPACITY_BYTES) || flowApi.CAPACITY_BYTES < 128
      || flowApi.CAPACITY_BYTES % 4 !== 0)) throw new Error('Water flow packet API required');
    const rayLod = getRayLodConfig();
    const terrainApi = getTerrainPacketApi();
    let terrainUploads = terrainApi.createUploadState();
    let atlasUploads = terrainApi.createCollectionUploadState?.();
    let terrainUploadMode = 'single';
    const waterApi = getWaterPacketApi();
    const waterCapacity = flowApi?.CAPACITY_BYTES ?? waterApi.CAPACITY_BYTES;
    if (device.limits && waterCapacity > device.limits.maxStorageBufferBindingSize) {
      throw new RangeError('Water flow exceeds storage binding capacity');
    }
    const sphereStrideFloats = 16;
    const boxStrideFloats = 24;
    const lineLightStrideFloats = 12;
    const characterTriFloatCapacity = rayLod.MAX_TRIS * rayLod.FLOATS_PER_TRI;
    const characterCapsuleFloatCapacity = MAX_SHADOW_CAPSULES * FLOATS_PER_SHADOW_CAPSULE;
    const shadowBvhOffset = characterTriFloatCapacity + characterCapsuleFloatCapacity;
    const maxCharFloats = shadowBvhOffset + SHADOW_BVH_FLOAT_CAPACITY;
    const sphereData = new Float32Array(maxSpheres * sphereStrideFloats);
    const boxData = new Float32Array(maxBoxes * boxStrideFloats);
    const boxWords = new Uint32Array(boxData.buffer);
    const lineLightData = new Float32Array(maxLineLights * lineLightStrideFloats);
    const characterData = new Float32Array(shadowBvhOffset);
    const sphereBuffer = device.createBuffer({
      size: sphereData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const boxBuffer = device.createBuffer({
      size: boxData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const lineLightBuffer = device.createBuffer({
      size: lineLightData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const characterBuffer = device.createBuffer({
      size: maxCharFloats * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    // Fixed bounded terrain capacity (~1.1 MiB). Bind-group owns this buffer handle.
    let terrainBuffer = device.createBuffer({
      size: terrainApi.CAPACITY_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      label: 'terrain-patch',
    });
    const disabledTerrain = terrainApi.packDisabled();
    device.queue.writeBuffer(terrainBuffer, 0, disabledTerrain);
    // Flow capacity is opt-in and fixed for the lifetime of binding 17.
    let waterBuffer = device.createBuffer({
      size: waterCapacity,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      label: 'water-surface',
    });
    const disabledWater = waterApi.packDisabled();
    device.queue.writeBuffer(waterBuffer, 0, disabledWater);
    // A zero vec4u is the immutable disabled packet for the shared wetness ABI.
    // STORAGE-only also prevents accidental uploads while this feature is off.
    const wetnessBuffer = device.createBuffer({
      size: 16, usage: GPUBufferUsage.STORAGE, label: 'surface-wetness-disabled',
    });

    function setScene(frame, scene, gpuPlan = null) {
      function copyIds(ids, count, capacity, kind) {
        if (!Number.isInteger(count) || count < 0 || count > capacity) {
          throw new RangeError(`scene ${kind} count exceeds buffer capacity`);
        }
        if (ids === undefined) return new Uint32Array(count);
        if (ids === null || ids.length !== count) throw new RangeError(`scene ${kind} IDs require explicit u32 values`);
        const copied = new Uint32Array(count);
        for (let i = 0; i < count; i++) {
          const id = ids[i];
          if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) {
            throw new RangeError(`scene ${kind} IDs require explicit u32 values`);
          }
          copied[i] = id;
        }
        return copied;
      }
      // Validate every identity before changing frame state or uploading any data.
      const surfaceIds = copyIds(scene.surfaceIds, scene.sphereCount, maxSpheres, 'sphere surface');
      const boxSurfaceIds = copyIds(scene.boxSurfaceIds, scene.boxCount ?? 0, maxBoxes, 'box surface');
      const boxMaterialIds = copyIds(scene.boxMaterialIds, scene.boxCount ?? 0, maxBoxes, 'box material');
      if (scene.waterFlowSurface != null && !flowApi) {
        throw new Error('Water flow is absent from this renderer; recreate RHI with waterFlow');
      }
      const bodyPacket = waterApi.pack(scene.waterBodies ?? [], scene.renderOrigin);
      const waterPacket = flowApi ? flowApi.append(bodyPacket, scene.waterFlowSurface) : bodyPacket;
      if (!(waterPacket instanceof Float32Array) || waterPacket.byteLength > waterCapacity) {
        throw new RangeError('Water packet exceeds buffer capacity');
      }
      frame.sphereCount = scene.sphereCount;
      frame.boxCount = scene.boxCount || 0;
      frame.lineLightCount = scene.lineLightCount || 0;
      const charTriCapacity = Math.floor(characterTriFloatCapacity / rayLod.FLOATS_PER_TRI);
      frame.characterTriCount = Math.min(scene.characterTris?.triCount || 0, charTriCapacity);
      frame.characterCapsuleCount = Math.min(scene.characterShadowCapsules?.count || 0, MAX_SHADOW_CAPSULES);
      frame.characterCapsuleOffset = characterTriFloatCapacity;
      const shadowBvh = scene.characterShadowBvh;
      if (gpuPlan && shadowBvh) throw new Error('CPU and GPU character shadow packets are mutually exclusive');
      if (gpuPlan) {
        if (!Number.isSafeInteger(gpuPlan.triCount) || gpuPlan.triCount <= 0
          || gpuPlan.nodeCount !== gpuPlan.triCount * 2 - 1
          || gpuPlan.triangleOffset !== gpuPlan.nodeCount * 8
          || gpuPlan.triangleOffset + gpuPlan.triCount * 16 > SHADOW_BVH_FLOAT_CAPACITY) {
          throw new RangeError('GPU character shadow packet exceeds capacity');
        }
        frame.characterCapsuleCount = -gpuPlan.nodeCount;
        frame.characterCapsuleOffset = shadowBvhOffset + gpuPlan.triangleOffset;
      }
      if (shadowBvh) {
        if (!(shadowBvh.data instanceof Float32Array) ||
            shadowBvh.triCount <= 0 || !Number.isInteger(shadowBvh.triCount) ||
            shadowBvh.nodeCount !== shadowBvh.triCount * 2 - 1 ||
            shadowBvh.triangleOffset !== shadowBvh.nodeCount * 8 ||
            shadowBvh.data.length !== shadowBvh.triangleOffset + shadowBvh.triCount * 16 ||
            shadowBvh.data.length > SHADOW_BVH_FLOAT_CAPACITY) {
          throw new RangeError('Invalid or oversized full character shadow BVH');
        }
        // Native ABI uses negative node count and absolute triangle float offset.
        frame.characterCapsuleCount = -shadowBvh.nodeCount;
        frame.characterCapsuleOffset = shadowBvhOffset + shadowBvh.triangleOffset;
      }
      sphereData.fill(0);
      for (let i = 0; i < scene.sphereCount; i++) {
        const base = i * sphereStrideFloats;
        sphereData[base + 0] = scene.centers[i * 3 + 0];
        sphereData[base + 1] = scene.centers[i * 3 + 1];
        sphereData[base + 2] = scene.centers[i * 3 + 2];
        sphereData[base + 3] = scene.radii[i];
        sphereData[base + 4] = scene.colors[i * 3 + 0];
        sphereData[base + 5] = scene.colors[i * 3 + 1];
        sphereData[base + 6] = scene.colors[i * 3 + 2];
        sphereData[base + 7] = scene.refls[i];
        sphereData[base + 8] = scene.roughs[i];
        sphereData[base + 9] = scene.emissions[i];
        sphereData[base + 10] = surfaceIds[i] & 0xffff;
        sphereData[base + 11] = surfaceIds[i] >>> 16;
        // Previous PRESENTED centers (not physics substep prevPos), current origin.
        if (scene.prevCenters) {
          sphereData[base + 12] = scene.prevCenters[i * 3 + 0];
          sphereData[base + 13] = scene.prevCenters[i * 3 + 1];
          sphereData[base + 14] = scene.prevCenters[i * 3 + 2];
        } else {
          sphereData[base + 12] = scene.centers[i * 3 + 0];
          sphereData[base + 13] = scene.centers[i * 3 + 1];
          sphereData[base + 14] = scene.centers[i * 3 + 2];
        }
        sphereData[base + 15] = scene.motionValid ? 1 : 0;
      }
      device.queue.writeBuffer(sphereBuffer, 0, sphereData);

      boxData.fill(0);
      for (let i = 0; i < frame.boxCount; i++) {
        const base = i * boxStrideFloats;
        boxData[base + 0] = scene.boxCenters[i * 3 + 0];
        boxData[base + 1] = scene.boxCenters[i * 3 + 1];
        boxData[base + 2] = scene.boxCenters[i * 3 + 2];
        boxData[base + 3] = scene.boxHalves[i * 3 + 0];
        boxData[base + 4] = scene.boxAxes[i * 9 + 0];
        boxData[base + 5] = scene.boxAxes[i * 9 + 1];
        boxData[base + 6] = scene.boxAxes[i * 9 + 2];
        boxData[base + 7] = scene.boxHalves[i * 3 + 1];
        boxData[base + 8] = scene.boxAxes[i * 9 + 3];
        boxData[base + 9] = scene.boxAxes[i * 9 + 4];
        boxData[base + 10] = scene.boxAxes[i * 9 + 5];
        boxData[base + 11] = scene.boxHalves[i * 3 + 2];
        boxData[base + 12] = scene.boxAxes[i * 9 + 6];
        boxData[base + 13] = scene.boxAxes[i * 9 + 7];
        boxData[base + 14] = scene.boxAxes[i * 9 + 8];
        boxData[base + 15] = scene.boxMaterials[i * 3 + 0];
        boxData[base + 16] = scene.boxColors[i * 3 + 0];
        boxData[base + 17] = scene.boxColors[i * 3 + 1];
        boxData[base + 18] = scene.boxColors[i * 3 + 2];
        boxData[base + 19] = scene.boxMaterials[i * 3 + 1];
        boxData[base + 20] = scene.boxMaterials[i * 3 + 2];
        boxData[base + 21] = boxSurfaceIds[i] & 0xffff;
        boxData[base + 22] = boxSurfaceIds[i] >>> 16;
        boxWords[base + 23] = boxMaterialIds[i];
      }
      device.queue.writeBuffer(boxBuffer, 0, boxData);

      lineLightData.fill(0);
      for (let i = 0; i < frame.lineLightCount; i++) {
        const base = i * lineLightStrideFloats;
        lineLightData[base + 0] = scene.lineLightP0[i * 3 + 0];
        lineLightData[base + 1] = scene.lineLightP0[i * 3 + 1];
        lineLightData[base + 2] = scene.lineLightP0[i * 3 + 2];
        lineLightData[base + 3] = scene.lineLightMeta[i * 2 + 0];
        lineLightData[base + 4] = scene.lineLightP1[i * 3 + 0];
        lineLightData[base + 5] = scene.lineLightP1[i * 3 + 1];
        lineLightData[base + 6] = scene.lineLightP1[i * 3 + 2];
        lineLightData[base + 7] = scene.lineLightMeta[i * 2 + 1];
        lineLightData[base + 8] = scene.lineLightColors[i * 3 + 0];
        lineLightData[base + 9] = scene.lineLightColors[i * 3 + 1];
        lineLightData[base + 10] = scene.lineLightColors[i * 3 + 2];
      }
      device.queue.writeBuffer(lineLightBuffer, 0, lineLightData);

      characterData.fill(0);
      if (scene.characterTris?.data && frame.characterTriCount > 0) {
        const floatCount = Math.min(
          scene.characterTris.data.length,
          frame.characterTriCount * rayLod.FLOATS_PER_TRI
        );
        characterData.set(scene.characterTris.data.subarray(0, floatCount), 0);
      }
      if (scene.characterShadowCapsules?.data && frame.characterCapsuleCount > 0) {
        const capsuleFloatCount = Math.min(
          scene.characterShadowCapsules.data.length,
          frame.characterCapsuleCount * FLOATS_PER_SHADOW_CAPSULE
        );
        characterData.set(
          scene.characterShadowCapsules.data.subarray(0, capsuleFloatCount),
          characterTriFloatCapacity
        );
      }
      device.queue.writeBuffer(characterBuffer, 0, characterData);
      if (shadowBvh) {
        device.queue.writeBuffer(characterBuffer,
          shadowBvhOffset * Float32Array.BYTES_PER_ELEMENT, shadowBvh.data);
      }

      // Explicit renderOrigin only — absence with an enabled patch throws inside pack().
      if (scene.terrainPatches != null) {
        if (!atlasUploads) throw new Error('terrain atlas producer unavailable');
        if (terrainUploadMode !== 'atlas') atlasUploads = terrainApi.createCollectionUploadState();
        atlasUploads.update(scene.terrainPatches, scene.renderOrigin, scene.terrainRevision ?? 0,
          (data, offset) => device.queue.writeBuffer(terrainBuffer, offset, data));
        terrainUploadMode = 'atlas';
      } else {
        if (terrainUploadMode !== 'single') terrainUploads = terrainApi.createUploadState();
        terrainUploads.update(scene.terrainPatch ?? null, scene.renderOrigin,
          scene.terrainRevision ?? 0,
          (data) => device.queue.writeBuffer(terrainBuffer, 0, data));
        terrainUploadMode = 'single';
      }
      device.queue.writeBuffer(waterBuffer, 0, waterPacket);
    }

    return {
      sphereBuffer,
      boxBuffer,
      lineLightBuffer,
      characterBuffer,
      wetnessBuffer,
      getCharacterShadowRefitOutput() {
        return { outputBuffer: characterBuffer, outputBaseFloats: shadowBvhOffset,
          outputFloatCapacity: maxCharFloats };
      },
      get terrainBuffer() { return terrainBuffer; },
      getTerrainUploadStats: () => terrainUploadMode === 'atlas' ? atlasUploads.stats() : terrainUploads.stats(),
      get waterBuffer() { return waterBuffer; },
      setScene,
      dispose() {
        sphereBuffer.destroy();
        boxBuffer.destroy();
        lineLightBuffer.destroy();
        characterBuffer.destroy();
        terrainBuffer.destroy();
        waterBuffer.destroy();
        wetnessBuffer.destroy();
      },
    };
  }

  window.EngineWebGPUSceneBuffers = { createWebGPUSceneBuffers };
})();
