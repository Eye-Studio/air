(function () {
  const VS_WGSL = `
struct Uniforms {
  viewProj: mat4x4f,
  model: mat4x4f,
  sunDir: vec4f,
  lighting: vec4f,
  localLightPos0: vec4f,
  localLightColor0: vec4f,
  localLightPos1: vec4f,
  localLightColor1: vec4f,
  localLightPos2: vec4f,
  localLightColor2: vec4f,
  shadowPlanePoint: vec4f,
  shadowPlaneNormal: vec4f,
  shadowDirOpacity: vec4f,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var texSampler: sampler;
@group(0) @binding(2) var colorMap: texture_2d<f32>;
@group(0) @binding(3) var normalMap: texture_2d<f32>;
@group(0) @binding(4) var metallicMap: texture_2d<f32>;
@group(0) @binding(5) var roughnessMap: texture_2d<f32>;
@group(0) @binding(6) var sceneColor: texture_2d<f32>;
@group(0) @binding(7) var sceneSampler: sampler;
@group(0) @binding(8) var focusMap: texture_2d<f32>;

struct VSIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
};
struct VSOut {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) worldPos: vec3f,
  @location(2) uv: vec2f,
  @location(3) sceneUv: vec2f,
  @location(4) cameraDepth: f32,
};

@vertex
fn vsMain(input: VSIn) -> VSOut {
  var result: VSOut;
  let wp = u.model * vec4f(input.position, 1.0);
  var clip = u.viewProj * wp;
  clip.y = clip.y - clip.w * u.lighting.w;
  result.position = clip;
  result.normal = normalize((u.model * vec4f(input.normal, 0.0)).xyz);
  result.worldPos = wp.xyz;
  result.uv = input.uv;
  result.sceneUv = vec2f(clip.x / max(clip.w, 1e-4), clip.y / max(clip.w, 1e-4)) * 0.5 + 0.5;
  result.sceneUv.y = 1.0 - result.sceneUv.y;
  result.cameraDepth = clip.w;
  return result;
}

@fragment
fn fsMain(input: VSOut) -> @location(0) vec4f {
  let uv = input.uv;
  let rawAlbedo = textureSample(colorMap, texSampler, uv).rgb;
  let nGeom = normalize(input.normal);
  let rawMapN = textureSample(normalMap, texSampler, uv).rgb * 2.0 - 1.0;
  let mapN = normalize(vec3f(rawMapN.x * 2.0, rawMapN.y * 2.0, rawMapN.z));
  let upRef = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(nGeom.y) > 0.92);
  let t = normalize(cross(upRef, nGeom));
  let b = cross(nGeom, t);
  let n = normalize(t * mapN.x + b * mapN.y + nGeom * mapN.z);
  let roughness = clamp(textureSample(roughnessMap, texSampler, uv).r, 0.04, 1.0);
  let albedoLuma = dot(rawAlbedo, vec3f(0.299, 0.587, 0.114));
  let visorMask = 1.0 - smoothstep(0.12, 0.30, albedoLuma);
  let relief = clamp(1.0 - rawMapN.z, 0.0, 1.0);
  let seamShade = clamp((0.66 - roughness) * 0.58 + relief * 0.18, 0.0, 0.22);
  let suitAlbedo = clamp(rawAlbedo * vec3f(0.985, 0.988, 0.995) * (1.0 - seamShade), vec3f(0.0), vec3f(1.0));
  let visorAlbedo = vec3f(0.018, 0.02, 0.024);
  let albedo = mix(suitAlbedo, visorAlbedo, visorMask);
  let clampedSceneUV = clamp(input.sceneUv, vec2f(0.0), vec2f(1.0));
  let sceneDepthLog = textureSampleLevel(focusMap, sceneSampler, clampedSceneUV, 0.0).g;
  let sceneDepth = exp2(sceneDepthLog) - 1.0;
  if (sceneDepth > 0.0 && input.cameraDepth > sceneDepth + 0.03) {
    discard;
  }

  let sunDir = normalize(u.sunDir.xyz);
  let ndl = max(dot(n, sunDir), 0.0);
  let sunCol = vec3f(1.0, 0.98, 0.94) * ndl * u.sunDir.w * u.lighting.x;
  let skyAmb = vec3f(0.74, 0.78, 0.84) * u.lighting.y;
  let diffuse = max(albedo * (sunCol * 0.85 + skyAmb * 1.15), albedo * 0.35 + vec3f(0.06));

  let suitRoughness = mix(0.10, clamp(0.70 + roughness * 0.18, 0.70, 0.90), 1.0 - visorMask);

  let viewDir = normalize(-input.worldPos);
  let halfDir = normalize(sunDir + viewDir);
  let ndh = max(dot(n, halfDir), 0.0);
  let specPower = mix(180.0, 28.0, 1.0 - visorMask);
  let specStrength = mix(0.78, 0.025, 1.0 - visorMask);
  let spec = pow(ndh, specPower) * specStrength;

  let R = reflect(-viewDir, n);
  let reflClip = u.viewProj * vec4f(input.worldPos + R * 0.12, 1.0);
  var sceneUV = reflClip.xy / max(reflClip.w, 1e-4) * 0.5 + 0.5;
  sceneUV.y = 1.0 - sceneUV.y;
  let inSceneBounds = sceneUV.x >= 0.0 && sceneUV.x <= 1.0 && sceneUV.y >= 0.0 && sceneUV.y <= 1.0;
  let clampedReflUV = clamp(sceneUV, vec2f(0.0, 0.0), vec2f(1.0, 1.0));
  let sceneRefl = textureSample(sceneColor, sceneSampler, clampedReflUV).rgb;
  let sky = pow(max(R.y * 0.5 + 0.5, 0.0), 1.4);
  let skyRefl = mix(vec3f(0.55, 0.62, 0.72), vec3f(1.0, 0.97, 0.92), sky) * (0.35 + u.sunDir.w * 0.08);
  let refl = mix(skyRefl, sceneRefl, select(0.0, 1.0, inSceneBounds));

  let ndv = max(dot(n, viewDir), 0.0);
  let fresnel = 0.04 + (1.0 - 0.04) * pow(1.0 - ndv, 5.0);
  let reflWeight = mix(0.02, mix(fresnel, 0.92, 0.85), visorMask) * (1.0 - suitRoughness * 0.12);
  var color = diffuse + vec3f(spec) * sunCol + refl * reflWeight;
  let localSpecPow = mix(150.0, 24.0, 1.0 - visorMask);
  let localSpecScale = mix(0.45, 0.02, 1.0 - visorMask);
  let localVec0 = u.localLightPos0.xyz - input.worldPos;
  let localDist0 = length(localVec0);
  if (u.localLightPos0.w > 0.001 && localDist0 > 0.04) {
    let lDir = localVec0 / localDist0;
    let localNdl = max(dot(n, lDir), 0.0);
    let localHalf = normalize(lDir + viewDir);
    let localSpec = pow(max(dot(n, localHalf), 0.0), localSpecPow) * localSpecScale;
    let falloff = u.localLightPos0.w / (1.0 + localDist0 * 0.30 + localDist0 * localDist0 * 0.05);
    color = color + albedo * u.localLightColor0.rgb * localNdl * falloff;
    color = color + u.localLightColor0.rgb * localSpec * falloff;
  }
  let localVec1 = u.localLightPos1.xyz - input.worldPos;
  let localDist1 = length(localVec1);
  if (u.localLightPos1.w > 0.001 && localDist1 > 0.04) {
    let lDir = localVec1 / localDist1;
    let localNdl = max(dot(n, lDir), 0.0);
    let localHalf = normalize(lDir + viewDir);
    let localSpec = pow(max(dot(n, localHalf), 0.0), localSpecPow) * localSpecScale;
    let falloff = u.localLightPos1.w / (1.0 + localDist1 * 0.30 + localDist1 * localDist1 * 0.05);
    color = color + albedo * u.localLightColor1.rgb * localNdl * falloff;
    color = color + u.localLightColor1.rgb * localSpec * falloff;
  }
  let localVec2 = u.localLightPos2.xyz - input.worldPos;
  let localDist2 = length(localVec2);
  if (u.localLightPos2.w > 0.001 && localDist2 > 0.04) {
    let lDir = localVec2 / localDist2;
    let localNdl = max(dot(n, lDir), 0.0);
    let localHalf = normalize(lDir + viewDir);
    let localSpec = pow(max(dot(n, localHalf), 0.0), localSpecPow) * localSpecScale;
    let falloff = u.localLightPos2.w / (1.0 + localDist2 * 0.30 + localDist2 * localDist2 * 0.05);
    color = color + albedo * u.localLightColor2.rgb * localNdl * falloff;
    color = color + u.localLightColor2.rgb * localSpec * falloff;
  }
  color = color * u.lighting.z;
  return vec4f(color, 1.0);
}`;

  const SHADOW_WGSL = `
struct Uniforms {
  viewProj: mat4x4f,
  model: mat4x4f,
  sunDir: vec4f,
  lighting: vec4f,
  localLightPos0: vec4f,
  localLightColor0: vec4f,
  localLightPos1: vec4f,
  localLightColor1: vec4f,
  localLightPos2: vec4f,
  localLightColor2: vec4f,
  shadowPlanePoint: vec4f,
  shadowPlaneNormal: vec4f,
  shadowDirOpacity: vec4f,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(7) var sceneSampler: sampler;
@group(0) @binding(8) var focusMap: texture_2d<f32>;

struct VSIn {
  @location(0) position: vec3f,
};
struct VSOut {
  @builtin(position) position: vec4f,
  @location(0) sceneUv: vec2f,
  @location(1) cameraDepth: f32,
};

@vertex
fn vsMain(input: VSIn) -> VSOut {
  var result: VSOut;
  let wp = u.model * vec4f(input.position, 1.0);
  let planeN = normalize(u.shadowPlaneNormal.xyz);
  var shadowDir = normalize(u.shadowDirOpacity.xyz);
  if (dot(planeN, shadowDir) > 0.0) {
    shadowDir = -shadowDir;
  }
  let denom = dot(planeN, shadowDir);
  if (abs(denom) < 1.0e-4) {
    result.position = vec4f(2.0, 2.0, 2.0, 1.0);
    result.sceneUv = vec2f(2.0, 2.0);
    result.cameraDepth = -1.0;
    return result;
  }
  let t = clamp(dot(planeN, u.shadowPlanePoint.xyz - wp.xyz) / denom, 0.0, 6.0);
  let projected = wp.xyz + shadowDir * t + planeN * 0.008;
  var clip = u.viewProj * vec4f(projected, 1.0);
  clip.y = clip.y - clip.w * u.lighting.w;
  result.position = clip;
  result.sceneUv = vec2f(clip.x / max(clip.w, 1e-4), clip.y / max(clip.w, 1e-4)) * 0.5 + 0.5;
  result.sceneUv.y = 1.0 - result.sceneUv.y;
  result.cameraDepth = clip.w;
  return result;
}

@fragment
fn fsMain(input: VSOut) -> @location(0) vec4f {
  let alpha = clamp(u.shadowDirOpacity.w, 0.0, 1.0);
  return vec4f(vec3f(0.0), alpha);
}`;

  async function loadGPUTexture(device, url, srgb = false, flipY = false) {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    const bitmap = await createImageBitmap(img, { premultiplyAlpha: 'none' });
    const texture = device.createTexture({
      size: [bitmap.width, bitmap.height],
      format: srgb ? 'rgba8unorm-srgb' : 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture(
      { source: bitmap, flipY },
      { texture },
      [bitmap.width, bitmap.height],
    );
    bitmap.close();
    return texture;
  }

  async function createWebGPUPass(device, format) {
    const uniformSize = 320;
    const uniformBuffer = device.createBuffer({
      size: uniformSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const uniformData = new Float32Array(uniformSize / 4);
    const texSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
    });
    const sceneSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });

    let pipeline = null;
    let shadowPipeline = null;
    let bindGroup = null;
    let vertexBuffer = null;
    let indexBuffer = null;
    let indexCount = 0;
    let indexFormat = 'uint16';
    let vertexCount = 0;
    let sourceVertexCount = 0;
    let gpuRemap = null;
    let ready = false;
    let colorTexture = null;
    let normalTexture = null;
    let metallicTexture = null;
    let roughnessTexture = null;
    let sceneTextureView = null;
    let focusTextureView = null;
    let externalColorView = null;
    let externalNormalView = null;
    let externalMetallicView = null;
    let externalRoughnessView = null;
    async function ensurePipeline() {
      if (!pipeline) {
        const module = device.createShaderModule({ code: VS_WGSL, label: 'character-pass' });
        const compilationInfo = await module.getCompilationInfo();
        for (const message of compilationInfo.messages) {
          if (message.type === 'error') {
            console.error(`Character WGSL ${message.lineNum}:${message.linePos}: ${message.message}`);
          }
        }
        pipeline = await device.createRenderPipelineAsync({
          layout: pipelineLayout,
          vertex: {
            module,
            entryPoint: 'vsMain',
            buffers: [{
              arrayStride: 32,
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x3' },
                { shaderLocation: 1, offset: 12, format: 'float32x3' },
                { shaderLocation: 2, offset: 24, format: 'float32x2' },
              ],
            }],
          },
          fragment: {
            module,
            entryPoint: 'fsMain',
            targets: [{ format }],
          },
          primitive: { topology: 'triangle-list', cullMode: 'back', frontFace: 'ccw' },
        });
      }
      if (!shadowPipeline) {
        const shadowModule = device.createShaderModule({ code: SHADOW_WGSL, label: 'character-shadow-pass' });
        const shadowInfo = await shadowModule.getCompilationInfo();
        for (const message of shadowInfo.messages) {
          if (message.type === 'error') {
            console.error(`CharacterShadow WGSL ${message.lineNum}:${message.linePos}: ${message.message}`);
          }
        }
        shadowPipeline = await device.createRenderPipelineAsync({
          layout: pipelineLayout,
          vertex: {
            module: shadowModule,
            entryPoint: 'vsMain',
            buffers: [{
              arrayStride: 32,
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x3' },
              ],
            }],
          },
          fragment: {
            module: shadowModule,
            entryPoint: 'fsMain',
            targets: [{
              format,
              blend: {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            }],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none', frontFace: 'ccw' },
        });
      }
    }

    function rebuildBindGroup() {
      const colorView = externalColorView || colorTexture?.createView();
      const normalView = externalNormalView || normalTexture?.createView();
      const metallicView = externalMetallicView || metallicTexture?.createView();
      const roughnessView = externalRoughnessView || roughnessTexture?.createView();
      if (!colorView || !normalView || !metallicView || !roughnessView || !sceneTextureView || !focusTextureView) return;
      bindGroup = device.createBindGroup({
        layout: bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: texSampler },
          { binding: 2, resource: colorView },
          { binding: 3, resource: normalView },
          { binding: 4, resource: metallicView },
          { binding: 5, resource: roughnessView },
          { binding: 6, resource: sceneTextureView },
          { binding: 7, resource: sceneSampler },
          { binding: 8, resource: focusTextureView },
        ],
      });
    }

    function interleaveFrame(positions, normals, uvs, remap, compactCount) {
      const count = remap ? compactCount : sourceVertexCount;
      const data = new Float32Array(count * 8);
      for (let i = 0; i < count; i++) {
        const src = remap ? remap[i] : i;
        const o = i * 8;
        const p = src * 3;
        const u = src * 2;
        data[o] = positions[p];
        data[o + 1] = positions[p + 1];
        data[o + 2] = positions[p + 2];
        data[o + 3] = normals[p];
        data[o + 4] = normals[p + 1];
        data[o + 5] = normals[p + 2];
        data[o + 6] = uvs[u];
        data[o + 7] = uvs[u + 1];
      }
      return data;
    }

    return {
      setTextureViews(views) {
        if (!views) return;
        externalColorView = views.color || null;
        externalNormalView = views.normal || null;
        externalMetallicView = views.metallic || null;
        externalRoughnessView = views.roughness || null;
        rebuildBindGroup();
      },
      async uploadMesh(mesh) {
        await ensurePipeline();
        gpuRemap = mesh.gpuRemap || null;
        sourceVertexCount = mesh.sourceVertexCount || mesh.vertexCount;
        vertexCount = mesh.vertexCount;
        if (vertexBuffer) vertexBuffer.destroy();
        if (indexBuffer) indexBuffer.destroy();
        if (!externalColorView) {
          if (colorTexture) colorTexture.destroy();
          if (normalTexture) normalTexture.destroy();
          if (metallicTexture) metallicTexture.destroy();
          if (roughnessTexture) roughnessTexture.destroy();
        }
        vertexBuffer = device.createBuffer({
          size: Math.max(1, (gpuRemap ? vertexCount : sourceVertexCount)) * 32,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
        indexBuffer = device.createBuffer({
          size: mesh.indices.byteLength,
          usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(indexBuffer, 0, mesh.indices);
        indexCount = mesh.indexCount;
        indexFormat = mesh.indices instanceof Uint32Array ? 'uint32' : 'uint16';
        if (!externalColorView) {
          const t = mesh.textures || {};
          colorTexture = await loadGPUTexture(device, t.color, true, true);
          normalTexture = await loadGPUTexture(device, t.normal, false, true);
          metallicTexture = await loadGPUTexture(device, t.metallic, false, true);
          roughnessTexture = await loadGPUTexture(device, t.roughness, false, true);
        }
        if (!sceneTextureView) {
          const dummyScene = device.createTexture({
            size: [1, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          sceneTextureView = dummyScene.createView();
        }
        if (!focusTextureView) {
          const dummyFocus = device.createTexture({
            size: [1, 1],
            format: 'rgba16float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          focusTextureView = dummyFocus.createView();
        }
        ready = true;
        rebuildBindGroup();
      },
      setSceneReflectionView(view) {
        sceneTextureView = view;
        rebuildBindGroup();
      },
      setSceneDepthView(view) {
        focusTextureView = view;
        rebuildBindGroup();
      },
      draw(encoder, textureView, drawState, viewport, lighting, shadow) {
        if (!ready || !indexCount || !pipeline || !lighting || !bindGroup) return;
        uniformData.set(drawState.viewProjMatrix, 0);
        uniformData.set(drawState.modelMatrix, 16);
        uniformData[32] = lighting.sunDir.x;
        uniformData[33] = lighting.sunDir.y;
        uniformData[34] = lighting.sunDir.z;
        uniformData[35] = lighting.sunIntensity ?? 0;
        uniformData[36] = lighting.sunShadow ?? 1;
        uniformData[37] = lighting.ambient ?? 0.35;
        uniformData[38] = lighting.exposure ?? 1;
        uniformData[39] = drawState.screenYBias ?? 0;
        const localLights = lighting.localLights || [];
        const l0 = localLights[0] || null;
        const l1 = localLights[1] || null;
        const l2 = localLights[2] || null;
        uniformData[40] = l0?.pos?.x ?? 0;
        uniformData[41] = l0?.pos?.y ?? 0;
        uniformData[42] = l0?.pos?.z ?? 0;
        uniformData[43] = l0?.intensity ?? 0;
        uniformData[44] = l0?.color?.r ?? 0;
        uniformData[45] = l0?.color?.g ?? 0;
        uniformData[46] = l0?.color?.b ?? 0;
        uniformData[47] = 0;
        uniformData[48] = l1?.pos?.x ?? 0;
        uniformData[49] = l1?.pos?.y ?? 0;
        uniformData[50] = l1?.pos?.z ?? 0;
        uniformData[51] = l1?.intensity ?? 0;
        uniformData[52] = l1?.color?.r ?? 0;
        uniformData[53] = l1?.color?.g ?? 0;
        uniformData[54] = l1?.color?.b ?? 0;
        uniformData[55] = 0;
        uniformData[56] = l2?.pos?.x ?? 0;
        uniformData[57] = l2?.pos?.y ?? 0;
        uniformData[58] = l2?.pos?.z ?? 0;
        uniformData[59] = l2?.intensity ?? 0;
        uniformData[60] = l2?.color?.r ?? 0;
        uniformData[61] = l2?.color?.g ?? 0;
        uniformData[62] = l2?.color?.b ?? 0;
        uniformData[63] = 0;
        const shadowList = Array.isArray(shadow)
          ? shadow.filter((entry) => (entry?.opacity ?? 0) > 0.001)
          : ((shadow?.opacity ?? 0) > 0.001 ? [shadow] : []);
        const shadowBase = shadowList[0] || null;
        uniformData[64] = shadowBase?.planePoint?.x ?? 0;
        uniformData[65] = shadowBase?.planePoint?.y ?? 0;
        uniformData[66] = shadowBase?.planePoint?.z ?? 0;
        uniformData[67] = 0;
        uniformData[68] = shadowBase?.planeNormal?.x ?? 0;
        uniformData[69] = shadowBase?.planeNormal?.y ?? 1;
        uniformData[70] = shadowBase?.planeNormal?.z ?? 0;
        uniformData[71] = 0;
        uniformData[72] = shadowBase?.dir?.x ?? 0;
        uniformData[73] = shadowBase?.dir?.y ?? -1;
        uniformData[74] = shadowBase?.dir?.z ?? 0;
        uniformData[75] = shadowBase?.opacity ?? 0;
        device.queue.writeBuffer(uniformBuffer, 0, uniformData);
        device.queue.writeBuffer(
          vertexBuffer,
          0,
          interleaveFrame(
            drawState.positions,
            drawState.normals,
            drawState.uvs,
            drawState.gpuRemap || gpuRemap,
            drawState.gpuVertexCount || vertexCount,
          ),
        );

        if (shadowPipeline && shadowList.length) {
          for (const shadowEntry of shadowList) {
            uniformData[64] = shadowEntry?.planePoint?.x ?? 0;
            uniformData[65] = shadowEntry?.planePoint?.y ?? 0;
            uniformData[66] = shadowEntry?.planePoint?.z ?? 0;
            uniformData[68] = shadowEntry?.planeNormal?.x ?? 0;
            uniformData[69] = shadowEntry?.planeNormal?.y ?? 1;
            uniformData[70] = shadowEntry?.planeNormal?.z ?? 0;
            uniformData[72] = shadowEntry?.dir?.x ?? 0;
            uniformData[73] = shadowEntry?.dir?.y ?? -1;
            uniformData[74] = shadowEntry?.dir?.z ?? 0;
            uniformData[75] = shadowEntry?.opacity ?? 0;
            device.queue.writeBuffer(uniformBuffer, 0, uniformData);
            const shadowPass = encoder.beginRenderPass({
              colorAttachments: [{
                view: textureView,
                loadOp: 'load',
                storeOp: 'store',
              }],
            });
            shadowPass.setPipeline(shadowPipeline);
            shadowPass.setBindGroup(0, bindGroup);
            shadowPass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, 0, 1);
            shadowPass.setScissorRect(viewport.x, viewport.y, viewport.width, viewport.height);
            shadowPass.setVertexBuffer(0, vertexBuffer);
            shadowPass.setIndexBuffer(indexBuffer, indexFormat);
            shadowPass.drawIndexed(indexCount);
            shadowPass.end();
          }
        }

        const pass = encoder.beginRenderPass({
          colorAttachments: [{
            view: textureView,
            loadOp: 'load',
            storeOp: 'store',
          }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, 0, 1);
        pass.setScissorRect(viewport.x, viewport.y, viewport.width, viewport.height);
        pass.setVertexBuffer(0, vertexBuffer);
        pass.setIndexBuffer(indexBuffer, indexFormat);
        pass.drawIndexed(indexCount);
        pass.end();
      },
      dispose() {
        uniformBuffer.destroy();
        if (vertexBuffer) vertexBuffer.destroy();
        if (indexBuffer) indexBuffer.destroy();
        if (colorTexture) colorTexture.destroy();
        if (normalTexture) normalTexture.destroy();
        if (metallicTexture) metallicTexture.destroy();
        if (roughnessTexture) roughnessTexture.destroy();
      },
    };
  }

  window.EngineCharacterPass = { createWebGPUPass };
})();
