(function () {
  function createBlitWGSL() {
    return `
struct VertexOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

struct BlitUniforms {
  // Live host overlay: show flag + active view count (1=mono, 2=stereo/compare).
  showCrosshair: f32,
  viewCount: f32,
  _pad0: f32,
  _pad1: f32,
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

@fragment
fn fsMain(in: VertexOut) -> @location(0) vec4f {
  let sampled = textureSample(blitTex, blitSampler, in.uv).rgb;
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
