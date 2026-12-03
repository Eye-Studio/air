(function () {
  const MAX_STOCHASTIC_SAMPLE_TICK = 0xffffff;

  function packStochasticSampleTick(raw) {
    const tick = raw ?? 0;
    if (!Number.isInteger(tick) || tick < 0 || tick > MAX_STOCHASTIC_SAMPLE_TICK) {
      throw new RangeError('stochasticSampleTick must be an integer in 0..=16777215');
    }
    return tick;
  }

  function nextStochasticSampleTick(previous) {
    const tick = packStochasticSampleTick(previous);
    return tick < MAX_STOCHASTIC_SAMPLE_TICK ? tick + 1 : 1;
  }

  function packCoverageSampleIndex(raw) {
    const index = raw == null ? 0 : raw;
    if (!Number.isInteger(index) || index < 0 || index > 4) {
      throw new RangeError(`coverageSampleIndex must be an integer in 0..=4, got ${String(raw)}`);
    }
    return index;
  }

  /** presentation EyeProjection order: left, right, down, up; omit or zero => legacy symmetric FOV rays. */
  function packEyeProjectionTangents(projection) {
    if (projection == null) {
      return [0, 0, 0, 0];
    }
    const { left, right, down, up } = projection;
    return [left, right, down, up];
  }

  function writeWebGPUUniforms(options) {
    const { device, viewCameraBasis, uniformData, frame, view, buffer, terrainTileUniform } = options;
    packCoverageSampleIndex(view.coverageSampleIndex);
    const stochasticSampleTick = packStochasticSampleTick(options.stochasticSampleTick ?? frame.stochasticSampleTick);
    uniformData.fill(0);
    uniformData[0] = view.resolutionWidth;
    uniformData[1] = view.resolutionHeight;
    uniformData[2] = view.eyeOffsetX;
    uniformData[3] = frame.time;
    uniformData[4] = view.camPos.x;
    uniformData[5] = view.camPos.y;
    uniformData[6] = view.camPos.z;
    uniformData[7] = frame.fov;
    uniformData[8] = view.camYaw;
    uniformData[9] = view.camPitch;
    uniformData[10] = frame.aperture;
    uniformData[11] = frame.focusDist;
    uniformData[12] = frame.showCrosshair;
    uniformData[13] = frame.enableShadows;
    uniformData[14] = frame.shadowMethod;
    uniformData[15] = frame.enableReflections;
    uniformData[16] = frame.enableSmartReflections;
    uniformData[17] = frame.reflectionBlurMethod;
    uniformData[18] = frame.enableReflectionShadows;
    uniformData[19] = frame.dofMode;
    uniformData[20] = frame.ambientMethod;
    uniformData[21] = frame.exposure;
    uniformData[22] = frame.enableAA;
    uniformData[23] = frame.frameAlpha;
    uniformData[24] = frame.reflectionMaxDist;
    uniformData[25] = frame.lightIntensity;
    uniformData[26] = frame.glowStrength;
    uniformData[27] = frame.sphereCount;
    uniformData[28] = frame.lightColor.r;
    uniformData[29] = frame.lightColor.g;
    uniformData[30] = frame.lightColor.b;
    uniformData[31] = frame.boxCount || 0;
    uniformData[32] = frame.playerLightPos.x;
    uniformData[33] = frame.playerLightPos.y;
    uniformData[34] = frame.playerLightPos.z;
    uniformData[35] = frame.playerLightIntensity;
    uniformData[36] = frame.playerLightColor.r;
    uniformData[37] = frame.playerLightColor.g;
    uniformData[38] = frame.playerLightColor.b;
    uniformData[39] = frame.skyRotation || 0;
    uniformData[40] = frame.sunDir.x;
    uniformData[41] = frame.sunDir.y;
    uniformData[42] = frame.sunDir.z;
    // Source enable applies to every transport consumer, including atmosphere.
    uniformData[43] = frame.enableSun > 0.5 ? frame.sunIntensity : 0;
    uniformData[44] = frame.enableSun;
    uniformData[45] = frame.sunAngularRadius;
    uniformData[46] = frame.enableAtmosphere;
    uniformData[47] = frame.atmosphereDensity;
    uniformData[48] = frame.atmosphereThickness;
    uniformData[49] = frame.atmosphereColor.r;
    uniformData[50] = frame.atmosphereColor.g;
    uniformData[51] = frame.atmosphereColor.b;
    uniformData[52] = frame.proceduralMipFiltering;
    uniformData[53] = view.camRoll || 0;
    uniformData[54] = frame.enableLensGhosts;
    uniformData[55] = frame.enableLensStreak;
    uniformData[56] = view.bodyCenter.x;
    uniformData[57] = view.bodyCenter.y;
    uniformData[58] = view.bodyCenter.z;
    uniformData[59] = view.cameraHeight || 0;
    const renderOrigin = view.renderOrigin || { x: 0, y: 0, z: 0 };
    uniformData[60] = renderOrigin.x;
    uniformData[61] = renderOrigin.y;
    uniformData[62] = renderOrigin.z;
    uniformData[63] = frame.renderSolverMode || 0;
    const cloudLayer = frame.cloudLayer || { enabled: false, bottom: 1800, top: 12000, density: 0 };
    uniformData[64] = cloudLayer.enabled ? 1 : 0;
    uniformData[65] = cloudLayer.bottom;
    uniformData[66] = cloudLayer.top;
    uniformData[67] = cloudLayer.density;
    uniformData[68] = terrainTileUniform[0];
    uniformData[69] = terrainTileUniform[1];
    uniformData[70] = terrainTileUniform[2];
    uniformData[71] = terrainTileUniform[3];
    const basis = viewCameraBasis(view);
    uniformData[72] = basis.forward.x;
    uniformData[73] = basis.forward.y;
    uniformData[74] = basis.forward.z;
    uniformData[75] = frame.playerLensIntensity || 0;
    uniformData[76] = basis.right.x;
    uniformData[77] = basis.right.y;
    uniformData[78] = basis.right.z;
    uniformData[79] = frame.dofNoiseResample || 0;
    uniformData[80] = basis.up.x;
    uniformData[81] = basis.up.y;
    uniformData[82] = basis.up.z;
    uniformData[83] = frame.characterInRayScene ? 1 : 0;
    const shadow = frame.characterShadow;
    if (shadow?.radius > 0) {
      uniformData[84] = shadow.center.x;
      uniformData[85] = shadow.center.y;
      uniformData[86] = shadow.center.z;
      uniformData[87] = shadow.radius;
    }
    uniformData[88] = frame.characterTriCount || 0;
    uniformData[89] = frame.gravityBodyRadius ?? 6371000;
    uniformData[90] = frame.lineLightCount || 0;
    uniformData[91] = frame.playerLightSpot?.lampRadius ?? 0.05;
    const lightDir = frame.playerLightDir || { x: 0, y: 0, z: 1 };
    uniformData[92] = lightDir.x;
    uniformData[93] = lightDir.y;
    uniformData[94] = lightDir.z;
    uniformData[95] = frame.playerLightCosOuter ?? 0.951;
    uniformData[96] = frame.useLabMaterials ? 1 : 0;
    uniformData[97] = frame.lineLightDrawGeometry ? 1 : 0;
    uniformData[98] = frame.characterCapsuleCount || 0;
    uniformData[99] = frame.characterCapsuleOffset || 0;
    // Subtract the planetary radius in CPU double precision, before GPU upload.
    const ringX = view.camPos.x - view.bodyCenter.x;
    const ringZ = view.camPos.z - view.bodyCenter.z;
    const ringRho = Math.hypot(ringX, ringZ);
    uniformData[100] = ringRho > 0 ? ringX / ringRho : 1;
    uniformData[101] = ringRho > 0 ? ringZ / ringRho : 0;
    uniformData[102] = ringRho - ((frame.gravityBodyRadius ?? 6371000) + 200000);
    uniformData[103] = view.camPos.y - view.bodyCenter.y;
    const ringArc = Math.atan2(ringZ, ringX) * ((frame.gravityBodyRadius ?? 6371000) + 200000);
    uniformData[104] = ((ringArc % 100) + 100) % 100;
    uniformData[105] = 24; // Bounded torus root iterations; runtime bound avoids compiler unrolling.
    uniformData[106] = 3; // Nearby rib indices on either side of the camera.
    uniformData[107] = view.coverageSampleIndex == null ? 0 : view.coverageSampleIndex;
    // Coverage orientation is defined on the first frame too, before history exists.
    uniformData[119] = -1;
    const prevMotion = view.prevMotion || frame.prevMotion;
    if (prevMotion) {
      uniformData[108] = prevMotion.camPos?.x ?? 0;
      uniformData[109] = prevMotion.camPos?.y ?? 0;
      uniformData[110] = prevMotion.camPos?.z ?? 0;
      uniformData[111] = prevMotion.fov ?? frame.fov ?? 60;
      uniformData[112] = prevMotion.forward?.x ?? 0;
      uniformData[113] = prevMotion.forward?.y ?? 0;
      uniformData[114] = prevMotion.forward?.z ?? 1;
      uniformData[115] = prevMotion.valid ?? 0;
      uniformData[116] = prevMotion.right?.x ?? 1;
      uniformData[117] = prevMotion.right?.y ?? 0;
      uniformData[118] = prevMotion.right?.z ?? 0;
      uniformData[119] = prevMotion.rayYSign ?? -1;
      uniformData[120] = prevMotion.up?.x ?? 0;
      uniformData[121] = prevMotion.up?.y ?? 1;
      uniformData[122] = prevMotion.up?.z ?? 0;
    }
    // prevCamUp.w is independent of camera history; zero retains legacy time sampling.
    uniformData[123] = stochasticSampleTick;
    const eyeTangents = packEyeProjectionTangents(options.eyeProjection ?? null);
    uniformData[124] = eyeTangents[0];
    uniformData[125] = eyeTangents[1];
    uniformData[126] = eyeTangents[2];
    uniformData[127] = eyeTangents[3];
    // Native cross-level tail: weight + 10*primaryPhysical; secondary bounds in the following vec4; browser leaves both zero.
    const bmngBlend = options.bmngTerrainBlendUniform ?? frame.bmngTerrainBlend ?? [0, 0, 0, 0];
    if (bmngBlend.length !== 4) {
      throw new RangeError('bmngTerrainBlendUniform must be a vec4');
    }
    const bmngSecondary =
      options.bmngTerrainSecondaryBoundsUniform ?? frame.bmngTerrainSecondaryBounds ?? [0, 0, 0, 0];
    if (bmngSecondary.length !== 4) {
      throw new RangeError('bmngTerrainSecondaryBoundsUniform must be a vec4');
    }
    for (let i = 0; i < 4; i++) uniformData[128 + i] = bmngBlend[i];
    for (let i = 0; i < 4; i++) uniformData[132 + i] = bmngSecondary[i];
    device.queue.writeBuffer(buffer, 0, uniformData);
  }

  window.EngineWebGPUUniforms = { writeWebGPUUniforms, packCoverageSampleIndex,
    packStochasticSampleTick, nextStochasticSampleTick, packEyeProjectionTangents };
})();