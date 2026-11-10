(function () {
  function createBlitWGSL({ upscale = false } = {}) {
    return `
struct VertexOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

struct BlitUniforms {
  // Live host overlay: show flag + active view count (1=mono, 2=stereo/compare).
  showCrosshair: f32,
  viewCount: f32,
  viewSplitPx: f32,
  edgeAAMask: f32,
  // Per-view UV centers in the same space as fsMain in.uv (after FLIP_UV_Y).
  center0: vec2f,
  center1: vec2f,
};

@group(0) @binding(0) var blitSampler: sampler;
@group(0) @binding(1) var blitTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> blit: BlitUniforms;

// Host presentation conventions, independent of the transport backend.
override FLIP_UV_Y: bool = false;
override TARGET_IS_SRGB: bool = false;
// true: HDR linear → displayTransfer + overlay (canvas path).
// false: already display-encoded composite (reduced-canvas → surface); no second transfer.
override APPLY_DISPLAY_TRANSFER: bool = true;

fn displayTransfer(color: vec3f) -> vec3f {
  var outCol = color / (color + vec3f(1.0));
  outCol = pow(max(outCol, vec3f(0.0)), vec3f(0.4545));
  if (!(outCol.x == outCol.x)) { outCol.x = 0.0; }
  if (!(outCol.y == outCol.y)) { outCol.y = 0.0; }
  if (!(outCol.z == outCol.z)) { outCol.z = 0.0; }
  return clamp(outCol, vec3f(0.0), vec3f(1.0));
}

fn crosshairAt(color: vec3f, uv: vec2f, center: vec2f) -> vec3f {
  let pixelUv = max(fwidth(uv), vec2f(1.0e-5));
  let crossPx = abs(uv - center) / pixelUv;
  let lineHalfPx = 0.70;
  let gapPx = 3.0;
  let lenPx = 7.0;
  let horizontal = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.y)) *
    smoothstep(gapPx - 0.8, gapPx, crossPx.x) *
    (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.x));
  let vertical = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.x)) *
    smoothstep(gapPx - 0.8, gapPx, crossPx.y) *
    (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.y));
  let crosshair = max(horizontal, vertical);
  let bgLuma = dot(color, vec3f(0.299, 0.587, 0.114));
  let inverted = 1.0 - color;
  let contrastColor = select(vec3f(0.96), vec3f(0.02), bgLuma > 0.55);
  let crosshairColor = mix(inverted, contrastColor, 0.65);
  return mix(color, crosshairColor, crosshair * 0.78);
}

fn applyCrosshair(color: vec3f, uv: vec2f) -> vec3f {
  if (blit.showCrosshair < 0.5) {
    return color;
  }
  var outCol = color;
  let count = i32(clamp(blit.viewCount, 1.0, 2.0));
  outCol = crosshairAt(outCol, uv, blit.center0);
  if (count > 1) {
    outCol = crosshairAt(outCol, uv, blit.center1);
  }
  return outCol;
}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex: u32) -> VertexOut {
  var pos = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0)
  );
  var uv = array<vec2f, 6>(
    vec2f(0.0, 1.0), vec2f(1.0, 1.0), vec2f(0.0, 0.0),
    vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(1.0, 0.0)
  );
  var out: VertexOut;
  out.pos = vec4f(pos[vertexIndex], 0.0, 1.0);
  out.uv = uv[vertexIndex];
  if (FLIP_UV_Y) { out.uv.y = 1.0 - out.uv.y; }
  return out;
}

fn presentationUv(uv: vec2f, eye: vec2f) -> vec2f {
  let size = vec2f(textureDimensions(blitTex));
  var lo = vec2f(0.5);
  var hi = size - vec2f(0.5);
  if (blit.viewCount > 1.5 && blit.viewSplitPx > 0.0 && blit.viewSplitPx < size.x) {
    if (eye.x * size.x < blit.viewSplitPx) { hi.x = blit.viewSplitPx - 0.5; }
    else { lo.x = blit.viewSplitPx + 0.5; }
  }
  return clamp(uv * size, lo, hi) / size;
}

fn presentationRadiance(color: vec3f) -> vec3f {
  // Source targets are rgba16float. Overflow means saturated light, not black.
  // Bound BEFORE filtering: zero/negative kernel weights times infinity are NaN.
  var finite = clamp(color, vec3f(0.0), vec3f(65504.0));
  if (!(color.x == color.x)) { finite.x = 0.0; }
  if (!(color.y == color.y)) { finite.y = 0.0; }
  if (!(color.z == color.z)) { finite.z = 0.0; }
  return finite;
}

fn presentationSample(uv: vec2f, eye: vec2f) -> vec3f {
  return presentationRadiance(textureSampleLevel(blitTex, blitSampler, presentationUv(uv, eye), 0.0).rgb);
}

fn edgeLuma(rgb: vec3f) -> f32 {
  return dot(rgb / (vec3f(1.0) + max(rgb, vec3f(0.0))), vec3f(0.299, 0.587, 0.114));
}

fn presentationAA(uv: vec2f, original: vec3f) -> vec3f {
  let secondView = blit.viewCount > 1.5 && uv.x * f32(textureDimensions(blitTex).x) >= blit.viewSplitPx;
  let mask = u32(clamp(blit.edgeAAMask, 0.0, 3.0));
  if ((mask & select(1u, 2u, secondView)) == 0u) { return original; }
  let px = 1.0 / vec2f(textureDimensions(blitTex));
  let nw = edgeLuma(presentationSample(uv + vec2f(-1.0,-1.0)*px, uv));
  let ne = edgeLuma(presentationSample(uv + vec2f(1.0,-1.0)*px, uv));
  let sw = edgeLuma(presentationSample(uv + vec2f(-1.0,1.0)*px, uv));
  let se = edgeLuma(presentationSample(uv + vec2f(1.0,1.0)*px, uv));
  let center = edgeLuma(presentationSample(uv, uv));
  let low = min(center, min(min(nw, ne), min(sw, se)));
  let high = max(center, max(max(nw, ne), max(sw, se)));
  if (high - low < max(0.025, high * 0.125)) { return original; }
  var direction = vec2f(-((nw+ne)-(sw+se)), (nw+sw)-(ne+se));
  let reduce = max((nw+ne+sw+se)*0.03125, 0.0078125);
  direction = clamp(direction / (min(abs(direction.x),abs(direction.y))+reduce), vec2f(-8.0),vec2f(8.0))*px;
  let a = 0.5*(presentationSample(uv-direction/6.0,uv)+presentationSample(uv+direction/6.0,uv));
  let b = a*0.5+0.25*(presentationSample(uv-direction*0.5,uv)+presentationSample(uv+direction*0.5,uv));
  let lb = edgeLuma(b);
  return select(b, a, lb < low || lb > high);
}

${upscale ? `
fn cubicWeights(t: f32) -> vec4f {
  let t2 = t * t;
  let t3 = t2 * t;
  return vec4f(-0.5*t + t2 - 0.5*t3, 1.0 - 2.5*t2 + 1.5*t3,
    0.5*t + 2.0*t2 - 1.5*t3, -0.5*t2 + 0.5*t3);
}

fn reconstruct(uv: vec2f) -> vec3f {
  let size = vec2i(textureDimensions(blitTex));
  let p = uv * vec2f(size) - vec2f(0.5);
  let base = vec2i(floor(p));
  let wx = cubicWeights(fract(p.x));
  let wy = cubicWeights(fract(p.y));
  var lo = vec2i(0);
  var hi = size - vec2i(1);
  // Split is the actual source viewport boundary, including odd stereo widths.
  let split = i32(blit.viewSplitPx);
  if (blit.viewCount > 1.5 && split > 0 && split < size.x) {
    if (uv.x * f32(size.x) < f32(split)) { hi.x = split - 1; }
    else { lo.x = split; }
  }
  var color = vec3f(0.0);
  var localMin = vec3f(3.402823e38);
  var localMax = vec3f(0.0);
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) {
      let value = presentationRadiance(textureLoad(blitTex, clamp(base + vec2i(x-1, y-1), lo, hi), 0).rgb);
      color += value * wx[x] * wy[y];
      if (x >= 1 && x <= 2 && y >= 1 && y <= 2) {
        localMin = min(localMin, value);
        localMax = max(localMax, value);
      }
    }
  }
  // Bound negative-lobe ringing to local HDR values, never to display white.
  return clamp(color, max(localMin, vec3f(0.0)), max(localMax, vec3f(0.0)));
}
` : ''}
@fragment
fn fsMain(in: VertexOut) -> @location(0) vec4f {
  let reconstructed = ${upscale ? 'reconstruct(in.uv)' : 'presentationSample(in.uv, in.uv)'};
  let sampled = presentationAA(in.uv, reconstructed);
  var color: vec3f;
  if (APPLY_DISPLAY_TRANSFER) {
    // One shared transfer after linear MB + temporal history.
    color = displayTransfer(sampled);
    color = applyCrosshair(color, in.uv);
  } else {
    // Display-encoded composite: pass through, overlay already applied upstream.
    color = sampled;
  }
  // Cancel automatic sRGB attachment encoding when the surface is sRGB.
  if (TARGET_IS_SRGB) {
    let rgb = max(color, vec3f(0.0));
    let linearOut = select(pow((rgb + vec3f(0.055)) / 1.055, vec3f(2.4)),
      rgb / 12.92, rgb <= vec3f(0.04045));
    return vec4f(linearOut, 1.0);
  }
  return vec4f(color, 1.0);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuBlit = { createBlitWGSL };
})();
