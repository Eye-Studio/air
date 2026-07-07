(function () {
  const FS_SURFACE = `
  vec2 uv = vUv;
  vec3 albedo = texture(uColorMap, uv).rgb;
  vec3 nGeom = normalize(vNormal);
  vec3 mapN = texture(uNormalMap, uv).rgb * 2.0 - 1.0;
  vec3 up = abs(nGeom.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 t = normalize(cross(up, nGeom));
  vec3 b = cross(nGeom, t);
  vec3 n = normalize(t * mapN.x + b * mapN.y + nGeom * mapN.z);
  float metallic = texture(uMetallicMap, uv).r;
  float roughness = clamp(texture(uRoughnessMap, uv).r, 0.04, 1.0);
`;

  const FS_LIGHTING = `
  vec3 sunDir = normalize(uSunDir);
  float ndl = max(dot(n, sunDir), 0.0);
  vec3 sunCol = vec3(1.0, 0.98, 0.94) * ndl * uSunIntensity * uSunShadow;
  vec3 skyAmb = vec3(0.74, 0.78, 0.84) * uAmbient;
  vec3 diffuse = albedo * (sunCol * 0.85 + skyAmb * 1.15);
  diffuse = max(diffuse, albedo * 0.35 + vec3(0.06));

  float visorMask = smoothstep(0.75, 0.92, metallic) * (1.0 - smoothstep(0.08, 0.28, roughness));
  float suitRoughness = mix(clamp(max(roughness, 0.62), 0.62, 1.0), roughness, visorMask);

  vec3 viewDir = normalize(-vWorldPos);
  vec3 halfDir = normalize(sunDir + viewDir);
  float ndh = max(dot(n, halfDir), 0.0);
  float specPower = mix(48.0, 160.0, visorMask);
  float spec = pow(ndh, specPower) * visorMask * 0.9;

  vec3 R = reflect(-viewDir, n);
  vec4 reflClip = uViewProj * vec4(vWorldPos + R * 0.12, 1.0);
  vec2 sceneUV = reflClip.xy / max(reflClip.w, 1e-4) * 0.5 + 0.5;
  sceneUV.y = 1.0 - sceneUV.y;
  vec3 refl = vec3(0.0);
  if (sceneUV.x >= 0.0 && sceneUV.x <= 1.0 && sceneUV.y >= 0.0 && sceneUV.y <= 1.0) {
    refl = texture(uSceneColor, sceneUV).rgb;
  } else {
    float sky = pow(max(R.y * 0.5 + 0.5, 0.0), 1.4);
    refl = mix(vec3(0.55, 0.62, 0.72), vec3(1.0, 0.97, 0.92), sky) * (0.35 + uSunIntensity * 0.08);
  }

  float ndv = max(dot(n, viewDir), 0.0);
  float fresnel = 0.04 + (1.0 - 0.04) * pow(1.0 - ndv, 5.0);
  float reflWeight = visorMask * mix(fresnel, 0.92, 0.85) * (1.0 - suitRoughness * 0.08);
  vec3 color = diffuse + vec3(spec) * sunCol + refl * reflWeight;
  outColor = vec4(color * uExposure, 1.0);
`;

  const VS_GLSL = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vNormal;
out vec3 vWorldPos;
out vec2 vUv;
void main() {
  vec4 wp = uModel * vec4(aPosition, 1.0);
  gl_Position = uViewProj * wp;
  vNormal = normalize(mat3(uModel) * aNormal);
  vWorldPos = wp.xyz;
  vUv = aUv;
}`;

  const FS_GLSL = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorldPos;
in vec2 vUv;
out vec4 outColor;
uniform mat4 uViewProj;
uniform vec3 uSunDir;
uniform float uSunIntensity;
uniform float uSunShadow;
uniform float uAmbient;
uniform float uExposure;
uniform sampler2D uColorMap;
uniform sampler2D uNormalMap;
uniform sampler2D uMetallicMap;
uniform sampler2D uRoughnessMap;
uniform sampler2D uSceneColor;
void main() {
  ${FS_SURFACE}
  ${FS_LIGHTING}
}`;

  function compileShader(gl, type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
    }
    return sh;
  }

  function loadTexture(gl, unit, url) {
    const tex = gl.createTexture();
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const img = new Image();
    img.onload = () => {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
    };
    img.onerror = () => console.warn('Character texture failed:', url);
    img.src = url;
    return tex;
  }

  function createWebGLPass(gl) {
    const program = gl.createProgram();
    gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, VS_GLSL));
    gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, FS_GLSL));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'program link failed');
    }

    const loc = {
      viewProj: gl.getUniformLocation(program, 'uViewProj'),
      model: gl.getUniformLocation(program, 'uModel'),
      sunDir: gl.getUniformLocation(program, 'uSunDir'),
      sunIntensity: gl.getUniformLocation(program, 'uSunIntensity'),
      sunShadow: gl.getUniformLocation(program, 'uSunShadow'),
      ambient: gl.getUniformLocation(program, 'uAmbient'),
      exposure: gl.getUniformLocation(program, 'uExposure'),
      colorMap: gl.getUniformLocation(program, 'uColorMap'),
      normalMap: gl.getUniformLocation(program, 'uNormalMap'),
      metallicMap: gl.getUniformLocation(program, 'uMetallicMap'),
      roughnessMap: gl.getUniformLocation(program, 'uRoughnessMap'),
      sceneColor: gl.getUniformLocation(program, 'uSceneColor'),
    };

    let vao = null;
    let posBuf = null;
    let normBuf = null;
    let uvBuf = null;
    let indexType = gl.UNSIGNED_SHORT;
    let indexCount = 0;
    let ready = false;
    let colorTex = null;
    let normalTex = null;
    let metallicTex = null;
    let roughnessTex = null;
    let sceneCopyTex = null;
    let sceneCopyW = 0;
    let sceneCopyH = 0;

    return {
      uploadMesh(mesh) {
        if (vao) gl.deleteVertexArray(vao);
        vao = gl.createVertexArray();
        gl.bindVertexArray(vao);

        posBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.vertexCount * 3 * 4, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

        normBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.vertexCount * 3 * 4, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

        uvBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

        const ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
        indexType = mesh.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        indexCount = mesh.indexCount;
        gl.bindVertexArray(null);

        if (colorTex) gl.deleteTexture(colorTex);
        if (normalTex) gl.deleteTexture(normalTex);
        if (metallicTex) gl.deleteTexture(metallicTex);
        if (roughnessTex) gl.deleteTexture(roughnessTex);
        const t = mesh.textures || {};
        colorTex = loadTexture(gl, gl.TEXTURE3, t.color);
        normalTex = loadTexture(gl, gl.TEXTURE4, t.normal);
        metallicTex = loadTexture(gl, gl.TEXTURE5, t.metallic);
        roughnessTex = loadTexture(gl, gl.TEXTURE6, t.roughness);
        ready = true;
      },
      draw(drawState, viewport, lighting) {
        if (!ready || !indexCount || !lighting) return;
        if (!sceneCopyTex || sceneCopyW !== viewport.width || sceneCopyH !== viewport.height) {
          if (sceneCopyTex) gl.deleteTexture(sceneCopyTex);
          sceneCopyTex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, sceneCopyTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, viewport.width, viewport.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          sceneCopyW = viewport.width;
          sceneCopyH = viewport.height;
        }
        gl.bindTexture(gl.TEXTURE_2D, sceneCopyTex);
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, viewport.x, viewport.y, viewport.width, viewport.height);

        gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CCW);
        gl.useProgram(program);
        gl.uniformMatrix4fv(loc.viewProj, false, drawState.viewProjMatrix);
        gl.uniformMatrix4fv(loc.model, false, drawState.modelMatrix);
        gl.uniform3f(loc.sunDir, lighting.sunDir.x, lighting.sunDir.y, lighting.sunDir.z);
        gl.uniform1f(loc.sunIntensity, lighting.sunIntensity ?? 0);
        gl.uniform1f(loc.sunShadow, lighting.sunShadow ?? 1);
        gl.uniform1f(loc.ambient, lighting.ambient ?? 0.35);
        gl.uniform1f(loc.exposure, lighting.exposure ?? 1);
        gl.uniform1i(loc.colorMap, 3);
        gl.uniform1i(loc.normalMap, 4);
        gl.uniform1i(loc.metallicMap, 5);
        gl.uniform1i(loc.roughnessMap, 6);
        gl.uniform1i(loc.sceneColor, 7);
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_2D, sceneCopyTex);

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, drawState.positions);
        gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, drawState.normals);
        gl.drawElements(gl.TRIANGLES, indexCount, indexType, 0);
        gl.bindVertexArray(null);
      },
      dispose() {
        if (vao) gl.deleteVertexArray(vao);
        gl.deleteProgram(program);
      },
    };
  }

  const VS_WGSL = `
struct Uniforms {
  viewProj: mat4x4f,
  model: mat4x4f,
  sunDir: vec4f,
  lighting: vec4f,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var texSampler: sampler;
@group(0) @binding(2) var colorMap: texture_2d<f32>;
@group(0) @binding(3) var normalMap: texture_2d<f32>;
@group(0) @binding(4) var metallicMap: texture_2d<f32>;
@group(0) @binding(5) var roughnessMap: texture_2d<f32>;
@group(0) @binding(6) var sceneColor: texture_2d<f32>;
@group(0) @binding(7) var sceneSampler: sampler;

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
  return result;
}

@fragment
fn fsMain(input: VSOut) -> @location(0) vec4f {
  let uv = input.uv;
  let albedo = textureSample(colorMap, texSampler, uv).rgb;
  let nGeom = normalize(input.normal);
  let mapN = textureSample(normalMap, texSampler, uv).rgb * 2.0 - 1.0;
  let upRef = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(nGeom.y) > 0.92);
  let t = normalize(cross(upRef, nGeom));
  let b = cross(nGeom, t);
  let n = normalize(t * mapN.x + b * mapN.y + nGeom * mapN.z);
  let metallic = textureSample(metallicMap, texSampler, uv).r;
  let roughness = clamp(textureSample(roughnessMap, texSampler, uv).r, 0.04, 1.0);

  let sunDir = normalize(u.sunDir.xyz);
  let ndl = max(dot(n, sunDir), 0.0);
  let sunCol = vec3f(1.0, 0.98, 0.94) * ndl * u.sunDir.w * u.lighting.x;
  let skyAmb = vec3f(0.74, 0.78, 0.84) * u.lighting.y;
  let diffuse = max(albedo * (sunCol * 0.85 + skyAmb * 1.15), albedo * 0.35 + vec3f(0.06));

  let visorMask = smoothstep(0.75, 0.92, metallic) * (1.0 - smoothstep(0.08, 0.28, roughness));
  let suitRoughness = mix(clamp(max(roughness, 0.62), 0.62, 1.0), roughness, visorMask);

  let viewDir = normalize(-input.worldPos);
  let halfDir = normalize(sunDir + viewDir);
  let ndh = max(dot(n, halfDir), 0.0);
  let specPower = mix(48.0, 160.0, visorMask);
  let spec = pow(ndh, specPower) * visorMask * 0.9;

  let R = reflect(-viewDir, n);
  let reflClip = u.viewProj * vec4f(input.worldPos + R * 0.12, 1.0);
  var sceneUV = reflClip.xy / max(reflClip.w, 1e-4) * 0.5 + 0.5;
  sceneUV.y = 1.0 - sceneUV.y;
  let inSceneBounds = sceneUV.x >= 0.0 && sceneUV.x <= 1.0 && sceneUV.y >= 0.0 && sceneUV.y <= 1.0;
  let clampedSceneUV = clamp(sceneUV, vec2f(0.0, 0.0), vec2f(1.0, 1.0));
  let sceneRefl = textureSample(sceneColor, sceneSampler, clampedSceneUV).rgb;
  let sky = pow(max(R.y * 0.5 + 0.5, 0.0), 1.4);
  let skyRefl = mix(vec3f(0.55, 0.62, 0.72), vec3f(1.0, 0.97, 0.92), sky) * (0.35 + u.sunDir.w * 0.08);
  let refl = mix(skyRefl, sceneRefl, select(0.0, 1.0, inSceneBounds));

  let ndv = max(dot(n, viewDir), 0.0);
  let fresnel = 0.04 + (1.0 - 0.04) * pow(1.0 - ndv, 5.0);
  let reflWeight = visorMask * mix(fresnel, 0.92, 0.85) * (1.0 - suitRoughness * 0.08);
  let color = (diffuse + vec3f(spec) * sunCol + refl * reflWeight) * u.lighting.z;
  return vec4f(color, 1.0);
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
    const uniformSize = 256;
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
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });

    let pipeline = null;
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
    let externalColorView = null;
    let externalNormalView = null;
    let externalMetallicView = null;
    let externalRoughnessView = null;

    async function ensurePipeline() {
      if (pipeline) return;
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

    function rebuildBindGroup() {
      const colorView = externalColorView || colorTexture?.createView();
      const normalView = externalNormalView || normalTexture?.createView();
      const metallicView = externalMetallicView || metallicTexture?.createView();
      const roughnessView = externalRoughnessView || roughnessTexture?.createView();
      if (!colorView || !normalView || !metallicView || !roughnessView || !sceneTextureView) return;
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
          colorTexture = await loadGPUTexture(device, t.color, true, false);
          normalTexture = await loadGPUTexture(device, t.normal, false, false);
          metallicTexture = await loadGPUTexture(device, t.metallic, false, false);
          roughnessTexture = await loadGPUTexture(device, t.roughness, false, false);
        }
        if (!sceneTextureView) {
          const dummyScene = device.createTexture({
            size: [1, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          sceneTextureView = dummyScene.createView();
        }
        ready = true;
        rebuildBindGroup();
      },
      setSceneReflectionView(view) {
        sceneTextureView = view;
        rebuildBindGroup();
      },
      draw(encoder, textureView, drawState, viewport, lighting) {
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

  window.EngineCharacterPass = { createWebGLPass, createWebGPUPass };
})();
