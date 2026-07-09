(function () {
  const MAX_SHADOW_CAPSULES = 24;
  const FLOATS_PER_SHADOW_CAPSULE = 8;

  function getRayLodConfig() {
    return window.EngineCharacterRayLod || { MAX_TRIS: 4096, FLOATS_PER_TRI: 16 };
  }

  function createWebGPUSceneBuffers(device, { maxSpheres, maxBoxes = 32, maxLineLights = 8 }) {
    const rayLod = getRayLodConfig();
    const sphereStrideFloats = 12;
    const boxStrideFloats = 24;
    const lineLightStrideFloats = 12;
    const characterTriFloatCapacity = rayLod.MAX_TRIS * rayLod.FLOATS_PER_TRI;
    const characterCapsuleFloatCapacity = MAX_SHADOW_CAPSULES * FLOATS_PER_SHADOW_CAPSULE;
    const maxCharFloats = characterTriFloatCapacity + characterCapsuleFloatCapacity;
    const sphereData = new Float32Array(maxSpheres * sphereStrideFloats);
    const boxData = new Float32Array(maxBoxes * boxStrideFloats);
    const lineLightData = new Float32Array(maxLineLights * lineLightStrideFloats);
    const characterData = new Float32Array(maxCharFloats);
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
      size: characterData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    function setScene(frame, scene) {
      frame.sphereCount = scene.sphereCount;
      frame.boxCount = scene.boxCount || 0;
      frame.lineLightCount = scene.lineLightCount || 0;
      const charTriCapacity = Math.floor(characterTriFloatCapacity / rayLod.FLOATS_PER_TRI);
      frame.characterTriCount = Math.min(scene.characterTris?.triCount || 0, charTriCapacity);
      frame.characterCapsuleCount = Math.min(scene.characterShadowCapsules?.count || 0, MAX_SHADOW_CAPSULES);
      frame.characterCapsuleOffset = characterTriFloatCapacity;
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
    }

    return {
      sphereBuffer,
      boxBuffer,
      lineLightBuffer,
      characterBuffer,
      setScene,
      dispose() {
        sphereBuffer.destroy();
        boxBuffer.destroy();
        lineLightBuffer.destroy();
        characterBuffer.destroy();
      },
    };
  }

  window.EngineWebGPUSceneBuffers = { createWebGPUSceneBuffers };
})();
