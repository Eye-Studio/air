(function () {
  const { limitBitmapForTexture, viewCameraBasis } = window.EngineRHIUtils;

  async function createWebGLRHI(canvas, { vsSource, fsSource, maxSpheres, maxBoxes = 32, maxLineLights = 8, groundTextureURL, nightTextureURL, labTextureURLs = {}, onStage: runStep }) {
    const gl = await runStep('WebGL · create context', () => {
      const context = canvas.getContext('webgl', { preserveDrawingBuffer: true });
      if (!context) {
        alert('WebGPU/WebGL не завезли. Браузер, брат, совсем не вывез.');
        throw new Error('No supported graphics backend');
      }
      return context;
    });

    function createShader(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const info = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`Shader compile failed: ${info}`);
      }
      return shader;
    }

    let vs;
    let fs;
    let program;
    const runProcess = runStep.runProcess || ((name, phases) => Promise.all(phases.map((p) => runStep(p.label, p.work))));
    await runProcess('WebGL shader compile', [
      {
        label: 'compile vertex shader',
        work: () => {
          vs = createShader(gl.VERTEX_SHADER, vsSource);
        },
      },
      {
        label: 'compile fragment shader',
        work: () => {
          fs = createShader(gl.FRAGMENT_SHADER, fsSource);
        },
      },
      {
        label: 'link program',
        work: () => {
          const linked = gl.createProgram();
          gl.attachShader(linked, vs);
          gl.attachShader(linked, fs);
          gl.linkProgram(linked);
          if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) {
            const info = gl.getProgramInfoLog(linked);
            gl.deleteProgram(linked);
            throw new Error(`Program link failed: ${info}`);
          }
          program = linked;
        },
      },
    ]);
    gl.useProgram(program);

    const loc = {
      aPosition: gl.getAttribLocation(program, 'aPosition'),
      uResolution: gl.getUniformLocation(program, 'uResolution'),
      uTime: gl.getUniformLocation(program, 'uTime'),
      uFov: gl.getUniformLocation(program, 'uFov'),
      uAperture: gl.getUniformLocation(program, 'uAperture'),
      uFocusDist: gl.getUniformLocation(program, 'uFocusDist'),
      uCamPos: gl.getUniformLocation(program, 'uCamPos'),
      uBodyCenter: gl.getUniformLocation(program, 'uBodyCenter'),
      uCameraHeight: gl.getUniformLocation(program, 'uCameraHeight'),
      uGravityBodyRadius: gl.getUniformLocation(program, 'uGravityBodyRadius'),
      uCamYaw: gl.getUniformLocation(program, 'uCamYaw'),
      uCamPitch: gl.getUniformLocation(program, 'uCamPitch'),
      uCamRoll: gl.getUniformLocation(program, 'uCamRoll'),
      uCamForward: gl.getUniformLocation(program, 'uCamForward'),
      uCamRight: gl.getUniformLocation(program, 'uCamRight'),
      uCamUp: gl.getUniformLocation(program, 'uCamUp'),
      uShowCrosshair: gl.getUniformLocation(program, 'uShowCrosshair'),
      uEnableShadows: gl.getUniformLocation(program, 'uEnableShadows'),
      uShadowMethod: gl.getUniformLocation(program, 'uShadowMethod'),
      uEnableReflections: gl.getUniformLocation(program, 'uEnableReflections'),
      uEnableSmartReflections: gl.getUniformLocation(program, 'uEnableSmartReflections'),
      uReflectionBlurMethod: gl.getUniformLocation(program, 'uReflectionBlurMethod'),
      uEnableReflectionShadows: gl.getUniformLocation(program, 'uEnableReflectionShadows'),
      uDofMode: gl.getUniformLocation(program, 'uDofMode'),
      uAmbientMethod: gl.getUniformLocation(program, 'uAmbientMethod'),
      uRenderSolverMode: gl.getUniformLocation(program, 'uRenderSolverMode'),
      uExposure: gl.getUniformLocation(program, 'uExposure'),
      uEnableAA: gl.getUniformLocation(program, 'uEnableAA'),
      uFrameAlpha: gl.getUniformLocation(program, 'uFrameAlpha'),
      uReflectionMaxDist: gl.getUniformLocation(program, 'uReflectionMaxDist'),
      uProceduralMipFiltering: gl.getUniformLocation(program, 'uProceduralMipFiltering'),
      uLightColor: gl.getUniformLocation(program, 'uLightColor'),
      uLightIntensity: gl.getUniformLocation(program, 'uLightIntensity'),
      uGlowStrength: gl.getUniformLocation(program, 'uGlowStrength'),
      uEnableLensGhosts: gl.getUniformLocation(program, 'uEnableLensGhosts'),
      uEnableLensStreak: gl.getUniformLocation(program, 'uEnableLensStreak'),
      uEnableSun: gl.getUniformLocation(program, 'uEnableSun'),
      uSunDir: gl.getUniformLocation(program, 'uSunDir'),
      uSunIntensity: gl.getUniformLocation(program, 'uSunIntensity'),
      uSunAngularRadius: gl.getUniformLocation(program, 'uSunAngularRadius'),
      uEnableAtmosphere: gl.getUniformLocation(program, 'uEnableAtmosphere'),
      uAtmosphereDensity: gl.getUniformLocation(program, 'uAtmosphereDensity'),
      uAtmosphereThickness: gl.getUniformLocation(program, 'uAtmosphereThickness'),
      uAtmosphereColor: gl.getUniformLocation(program, 'uAtmosphereColor'),
      uCloudLayer: gl.getUniformLocation(program, 'uCloudLayer'),
      uRenderOrigin: gl.getUniformLocation(program, 'uRenderOrigin'),
      uPlayerLightPos: gl.getUniformLocation(program, 'uPlayerLightPos'),
      uPlayerLightDir: gl.getUniformLocation(program, 'uPlayerLightDir'),
      uPlayerLightSpot: gl.getUniformLocation(program, 'uPlayerLightSpot'),
      uPlayerLightColor: gl.getUniformLocation(program, 'uPlayerLightColor'),
      uPlayerLightIntensity: gl.getUniformLocation(program, 'uPlayerLightIntensity'),
      uPlayerLensIntensity: gl.getUniformLocation(program, 'uPlayerLensIntensity'),
      uSphereCount: gl.getUniformLocation(program, 'uSphereCount'),
      uSphereCenter: gl.getUniformLocation(program, 'uSphereCenter[0]'),
      uSphereRadius: gl.getUniformLocation(program, 'uSphereRadius[0]'),
      uSphereColor: gl.getUniformLocation(program, 'uSphereColor[0]'),
      uSphereReflectivity: gl.getUniformLocation(program, 'uSphereReflectivity[0]'),
      uSphereRoughness: gl.getUniformLocation(program, 'uSphereRoughness[0]'),
      uSphereEmission: gl.getUniformLocation(program, 'uSphereEmission[0]'),
      uBoxCount: gl.getUniformLocation(program, 'uBoxCount'),
      uBoxCenter: gl.getUniformLocation(program, 'uBoxCenter[0]'),
      uBoxAxisX: gl.getUniformLocation(program, 'uBoxAxisX[0]'),
      uBoxAxisY: gl.getUniformLocation(program, 'uBoxAxisY[0]'),
      uBoxAxisZ: gl.getUniformLocation(program, 'uBoxAxisZ[0]'),
      uBoxHalfSize: gl.getUniformLocation(program, 'uBoxHalfSize[0]'),
      uBoxColor: gl.getUniformLocation(program, 'uBoxColor[0]'),
      uBoxMaterial: gl.getUniformLocation(program, 'uBoxMaterial[0]'),
      uLineLightCount: gl.getUniformLocation(program, 'uLineLightCount'),
      uLineLightP0: gl.getUniformLocation(program, 'uLineLightP0[0]'),
      uLineLightP1: gl.getUniformLocation(program, 'uLineLightP1[0]'),
      uLineLightMeta: gl.getUniformLocation(program, 'uLineLightMeta[0]'),
      uLineLightColor: gl.getUniformLocation(program, 'uLineLightColor[0]'),
      uEyeOffsetX: gl.getUniformLocation(program, 'uEyeOffsetX'),
      uGroundTexture: gl.getUniformLocation(program, 'uGroundTexture'),
      uNightTexture: gl.getUniformLocation(program, 'uNightTexture'),
      uTerrainTexture: gl.getUniformLocation(program, 'uTerrainTexture'),
      uTerrainTile: gl.getUniformLocation(program, 'uTerrainTile'),
      uUseGroundTexture: gl.getUniformLocation(program, 'uUseGroundTexture'),
      uUseLabMaterials: gl.getUniformLocation(program, 'uUseLabMaterials'),
      uLineLightDrawGeometry: gl.getUniformLocation(program, 'uLineLightDrawGeometry'),
      uLabFloorTexture: gl.getUniformLocation(program, 'uLabFloorTexture'),
      uLabWallTexture: gl.getUniformLocation(program, 'uLabWallTexture'),
      uLabCeilingTexture: gl.getUniformLocation(program, 'uLabCeilingTexture'),
      uSkyRotation: gl.getUniformLocation(program, 'uSkyRotation'),
      uCharacterShadowCenter: gl.getUniformLocation(program, 'uCharacterShadowCenter'),
      uCharacterShadowRadius: gl.getUniformLocation(program, 'uCharacterShadowRadius'),
    };

    const vertices = new Float32Array([
      -1, -1, 1, -1, -1, 1,
      -1, 1, 1, -1, 1, 1,
    ]);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc.aPosition);
    gl.vertexAttribPointer(loc.aPosition, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(loc.uGroundTexture, 0);
    gl.uniform1i(loc.uNightTexture, 1);
    gl.uniform1i(loc.uTerrainTexture, 2);
    gl.uniform1i(loc.uLabFloorTexture, 3);
    gl.uniform1i(loc.uLabWallTexture, 4);
    gl.uniform1i(loc.uLabCeilingTexture, 5);

    const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic') ||
      gl.getExtension('MOZ_EXT_texture_filter_anisotropic') ||
      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    const maxAniso = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 0;

    function createTexture(unit, placeholder, url, label) {
      const texture = gl.createTexture();
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, placeholder);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (anisoExt) {
        gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
      }
      if (!url) return texture;
      const img = new Image();
      img.onload = () => {
        const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        const target = fitTextureSize(img.naturalWidth || img.width, img.naturalHeight || img.height, maxTextureSize);
        const textureSource = target.scaled
          ? drawResizedImage(img, target.width, target.height)
          : img;
        if (target.scaled) {
          console.info(`${label} texture ${img.width}x${img.height} exceeds WebGL limit ${maxTextureSize}; downscaling to ${target.width}x${target.height}.`);
        }
        gl.activeTexture(unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textureSource);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.uniform1f(loc.uUseGroundTexture, 1.0);
      };
      img.onerror = () => console.warn(`${label} texture failed to load:`, url);
      img.src = url;
      return texture;
    }
    let groundTexture;
    let nightTexture;
    let terrainTexture;
    let labFloorTexture;
    let labWallTexture;
    let labCeilingTexture;
    await runStep('WebGL · create textures', () => {
      groundTexture = createTexture(gl.TEXTURE0, new Uint8Array([92, 88, 82, 255]), groundTextureURL, 'Ground');
      nightTexture = createTexture(gl.TEXTURE1, new Uint8Array([0, 0, 0, 255]), nightTextureURL, 'Night');
      terrainTexture = createTexture(gl.TEXTURE2, new Uint8Array([128, 128, 255, 255]), '', 'Terrain');
      labFloorTexture = createTexture(gl.TEXTURE3, new Uint8Array([92, 88, 82, 255]), labTextureURLs.floor, 'LabFloor');
      labWallTexture = createTexture(gl.TEXTURE4, new Uint8Array([235, 235, 238, 255]), labTextureURLs.wall, 'LabWall');
      labCeilingTexture = createTexture(
        gl.TEXTURE5,
        new Uint8Array([250, 250, 252, 255]),
        labTextureURLs.ceiling || labTextureURLs.wall,
        'LabCeiling'
      );
    });
    let terrainTileUniform = [0, 0, 0, 0];

    const characterPass = window.EngineCharacterPass
      ? window.EngineCharacterPass.createWebGLPass(gl)
      : null;

    return {
      backend: 'webgl',
      dispose() {
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        gl.deleteTexture(groundTexture);
        gl.deleteTexture(nightTexture);
        gl.deleteTexture(terrainTexture);
        gl.deleteTexture(labFloorTexture);
        gl.deleteTexture(labWallTexture);
        gl.deleteTexture(labCeilingTexture);
      },
      updateTerrainTile(sample) {
        if (!sample?.image || !sample.bounds) {
          terrainTileUniform = [0, 0, 0, 0];
          return;
        }
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, terrainTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sample.image);
        gl.generateMipmap(gl.TEXTURE_2D);
        terrainTileUniform = [sample.bounds.latMax, sample.bounds.lonMin, sample.bounds.lonMax, sample.bounds.latMin];
      },
      resize(width, height) {
        gl.viewport(0, 0, width, height);
        gl.uniform2f(loc.uResolution, width, height);
        gl.disable(gl.BLEND);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      },
      setScene(scene) {
        gl.uniform1i(loc.uSphereCount, scene.sphereCount);
        gl.uniform3fv(loc.uSphereCenter, scene.centers);
        gl.uniform1fv(loc.uSphereRadius, scene.radii);
        gl.uniform3fv(loc.uSphereColor, scene.colors);
        gl.uniform1fv(loc.uSphereReflectivity, scene.refls);
        gl.uniform1fv(loc.uSphereRoughness, scene.roughs);
        gl.uniform1fv(loc.uSphereEmission, scene.emissions);
        gl.uniform1i(loc.uBoxCount, scene.boxCount || 0);
        gl.uniform3fv(loc.uBoxCenter, scene.boxCenters || new Float32Array(maxBoxes * 3));
        const axes = scene.boxAxes || new Float32Array(maxBoxes * 9);
        const axisX = new Float32Array(maxBoxes * 3);
        const axisY = new Float32Array(maxBoxes * 3);
        const axisZ = new Float32Array(maxBoxes * 3);
        for (let i = 0; i < maxBoxes; i++) {
          axisX[i * 3 + 0] = axes[i * 9 + 0]; axisX[i * 3 + 1] = axes[i * 9 + 1]; axisX[i * 3 + 2] = axes[i * 9 + 2];
          axisY[i * 3 + 0] = axes[i * 9 + 3]; axisY[i * 3 + 1] = axes[i * 9 + 4]; axisY[i * 3 + 2] = axes[i * 9 + 5];
          axisZ[i * 3 + 0] = axes[i * 9 + 6]; axisZ[i * 3 + 1] = axes[i * 9 + 7]; axisZ[i * 3 + 2] = axes[i * 9 + 8];
        }
        gl.uniform3fv(loc.uBoxAxisX, axisX);
        gl.uniform3fv(loc.uBoxAxisY, axisY);
        gl.uniform3fv(loc.uBoxAxisZ, axisZ);
        gl.uniform3fv(loc.uBoxHalfSize, scene.boxHalves || new Float32Array(maxBoxes * 3));
        gl.uniform3fv(loc.uBoxColor, scene.boxColors || new Float32Array(maxBoxes * 3));
        const materials = scene.boxMaterials || new Float32Array(maxBoxes * 3);
        const materialVec4 = new Float32Array(maxBoxes * 4);
        for (let i = 0; i < maxBoxes; i++) {
          materialVec4[i * 4 + 0] = materials[i * 3 + 0];
          materialVec4[i * 4 + 1] = materials[i * 3 + 1];
          materialVec4[i * 4 + 2] = materials[i * 3 + 2];
        }
        gl.uniform4fv(loc.uBoxMaterial, materialVec4);
        gl.uniform1i(loc.uLineLightCount, scene.lineLightCount || 0);
        gl.uniform3fv(loc.uLineLightP0, scene.lineLightP0 || new Float32Array(maxLineLights * 3));
        gl.uniform3fv(loc.uLineLightP1, scene.lineLightP1 || new Float32Array(maxLineLights * 3));
        gl.uniform4fv(loc.uLineLightMeta, (() => {
          const src = scene.lineLightMeta || new Float32Array(maxLineLights * 2);
          const out = new Float32Array(maxLineLights * 4);
          for (let i = 0; i < maxLineLights; i++) {
            out[i * 4 + 0] = src[i * 2 + 0];
            out[i * 4 + 1] = src[i * 2 + 1];
          }
          return out;
        })());
        gl.uniform3fv(loc.uLineLightColor, scene.lineLightColors || new Float32Array(maxLineLights * 3));
        const shadow = scene.characterShadow;
        if (shadow?.radius > 0) {
          gl.uniform3f(loc.uCharacterShadowCenter, shadow.center.x, shadow.center.y, shadow.center.z);
          gl.uniform1f(loc.uCharacterShadowRadius, shadow.radius);
        } else {
          gl.uniform3f(loc.uCharacterShadowCenter, 0, 0, 0);
          gl.uniform1f(loc.uCharacterShadowRadius, 0);
        }
      },
      beginFrame(frame) {
        if (frame.motionBlurActive && frame.resetMotionBlur) {
          gl.disable(gl.BLEND);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        if (frame.motionBlurActive) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        } else {
          gl.disable(gl.BLEND);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }

        gl.uniform1f(loc.uTime, frame.time);
        gl.uniform1f(loc.uFov, frame.fov);
        gl.uniform1f(loc.uAperture, frame.aperture);
        gl.uniform1f(loc.uFocusDist, frame.focusDist);
        gl.uniform1f(loc.uShowCrosshair, frame.showCrosshair);
        gl.uniform1f(loc.uEnableShadows, frame.enableShadows);
        gl.uniform1f(loc.uShadowMethod, frame.shadowMethod);
        gl.uniform1f(loc.uEnableReflections, frame.enableReflections);
        gl.uniform1f(loc.uEnableSmartReflections, frame.enableSmartReflections);
        gl.uniform1f(loc.uReflectionBlurMethod, frame.reflectionBlurMethod);
        gl.uniform1f(loc.uEnableReflectionShadows, frame.enableReflectionShadows);
        gl.uniform1f(loc.uDofMode, frame.dofMode);
        gl.uniform1f(loc.uAmbientMethod, frame.ambientMethod);
        gl.uniform1f(loc.uRenderSolverMode, frame.renderSolverMode || 0);
        gl.uniform1f(loc.uExposure, frame.exposure);
        gl.uniform1f(loc.uEnableAA, frame.enableAA);
        gl.uniform1f(loc.uFrameAlpha, frame.resetMotionBlur ? 1.0 : frame.frameAlpha);
        gl.uniform1f(loc.uReflectionMaxDist, frame.reflectionMaxDist);
        gl.uniform1f(loc.uProceduralMipFiltering, frame.proceduralMipFiltering);
        gl.uniform1f(loc.uSkyRotation, frame.skyRotation || 0);
        gl.uniform1f(loc.uPlayerLensIntensity, frame.playerLensIntensity || 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, groundTexture);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, nightTexture);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, terrainTexture);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, labFloorTexture);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, labWallTexture);
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, labCeilingTexture);
        gl.uniform4f(loc.uTerrainTile, terrainTileUniform[0], terrainTileUniform[1], terrainTileUniform[2], terrainTileUniform[3]);
        gl.uniform1f(loc.uUseLabMaterials, frame.useLabMaterials ? 1.0 : 0.0);
        gl.uniform1f(loc.uLineLightDrawGeometry, frame.lineLightDrawGeometry ? 1.0 : 0.0);
        gl.uniform1f(loc.uUseGroundTexture, frame.useLabMaterials ? 0.0 : 1.0);
        gl.uniform3f(loc.uLightColor, frame.lightColor.r, frame.lightColor.g, frame.lightColor.b);
        gl.uniform1f(loc.uLightIntensity, frame.lightIntensity);
        gl.uniform1f(loc.uGlowStrength, frame.glowStrength);
        gl.uniform1f(loc.uEnableLensGhosts, frame.enableLensGhosts);
        gl.uniform1f(loc.uEnableLensStreak, frame.enableLensStreak);
        gl.uniform1f(loc.uEnableSun, frame.enableSun);
        gl.uniform3f(loc.uSunDir, frame.sunDir.x, frame.sunDir.y, frame.sunDir.z);
        gl.uniform1f(loc.uSunIntensity, frame.sunIntensity);
        gl.uniform1f(loc.uSunAngularRadius, frame.sunAngularRadius);
        gl.uniform1f(loc.uEnableAtmosphere, frame.enableAtmosphere);
        gl.uniform1f(loc.uAtmosphereDensity, frame.atmosphereDensity);
        gl.uniform1f(loc.uAtmosphereThickness, frame.atmosphereThickness);
        gl.uniform3f(loc.uAtmosphereColor, frame.atmosphereColor.r, frame.atmosphereColor.g, frame.atmosphereColor.b);
        const cloudLayer = frame.cloudLayer || { enabled: false, bottom: 1800, top: 12000, density: 0 };
        gl.uniform4f(
          loc.uCloudLayer,
          cloudLayer.enabled ? 1.0 : 0.0,
          cloudLayer.bottom,
          cloudLayer.top,
          cloudLayer.density
        );
        gl.uniform3f(loc.uPlayerLightPos, frame.playerLightPos.x, frame.playerLightPos.y, frame.playerLightPos.z);
        const lightDir = frame.playerLightDir || { x: 0, y: 0, z: 1 };
        gl.uniform3f(loc.uPlayerLightDir, lightDir.x, lightDir.y, lightDir.z);
        const spot = frame.playerLightSpot || { cosOuter: 0.951, lampRadius: 0.05 };
        gl.uniform2f(loc.uPlayerLightSpot, frame.playerLightCosOuter ?? spot.cosOuter ?? 0.951, spot.lampRadius ?? 0.05);
        gl.uniform3f(loc.uPlayerLightColor, frame.playerLightColor.r, frame.playerLightColor.g, frame.playerLightColor.b);
        gl.uniform1f(loc.uPlayerLightIntensity, frame.playerLightIntensity);
      },
      drawView(view) {
        gl.viewport(view.x, view.y, view.width, view.height);
        gl.uniform2f(loc.uResolution, view.resolutionWidth, view.resolutionHeight);
        gl.uniform1f(loc.uEyeOffsetX, view.eyeOffsetX);
        gl.uniform3f(loc.uCamPos, view.camPos.x, view.camPos.y, view.camPos.z);
        const renderOrigin = view.renderOrigin || { x: 0, y: 0, z: 0 };
        gl.uniform3f(loc.uRenderOrigin, renderOrigin.x, renderOrigin.y, renderOrigin.z);
        gl.uniform3f(loc.uBodyCenter, view.bodyCenter.x, view.bodyCenter.y, view.bodyCenter.z);
        gl.uniform1f(loc.uCameraHeight, view.cameraHeight || 0);
        gl.uniform1f(loc.uGravityBodyRadius, frame.gravityBodyRadius ?? 6371000);
        gl.uniform1f(loc.uCamYaw, view.camYaw);
        gl.uniform1f(loc.uCamPitch, view.camPitch);
        gl.uniform1f(loc.uCamRoll, view.camRoll || 0);
        const basis = viewCameraBasis(view);
        gl.uniform3f(loc.uCamForward, basis.forward.x, basis.forward.y, basis.forward.z);
        gl.uniform3f(loc.uCamRight, basis.right.x, basis.right.y, basis.right.z);
        gl.uniform3f(loc.uCamUp, basis.up.x, basis.up.y, basis.up.z);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      },
      uploadCharacterMesh(mesh) {
        if (characterPass) characterPass.uploadMesh(mesh);
      },
      drawCharacter(drawState, viewport, lighting) {
        if (characterPass) characterPass.draw(drawState, viewport, lighting);
      },
      endFrame() {},
    };
  }

  window.EngineWebGLRHI = { createWebGLRHI };
})();
