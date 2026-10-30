
struct OpticalDepthModel { params: vec4f }

fn odHorizon(model: OpticalDepthModel, h: f32) -> f32 {
  let R = model.params.x;
  return -sqrt(max(h * (2.0 * R + h), 0.0)) / (R + h);
}

fn odExteriorCoordinate(model: OpticalDepthModel, h: f32, mu: f32) -> vec2f {
  let horizon = odHorizon(model, h);
  return sqrt(clamp(vec2f((mu - horizon) / (1.0 - horizon), h / model.params.y),
    vec2f(0.0), vec2f(1.0)));
}

@group(0) @binding(0) var<uniform> odModel: OpticalDepthModel;
@group(0) @binding(1) var odOutput: texture_storage_2d<r32float, write>;

fn odExteriorIntegral(model: OpticalDepthModel, h: f32, mu: f32) -> f32 {
  let R = model.params.x;
  let H = model.params.y;
  let r = R + h;
  let b = r * mu;
  let c = (H - h) * (2.0 * R + H + h);
  let root = sqrt(max(b * b + c, 0.0));
  var rayLength = root - b;
  if (b >= 0.0) {
    rayLength = 0.0;
    if (c > 0.0) { rayLength = c / (root + b); }
  }
  let count = u32(model.params.w);
  let step = rayLength / f32(count);
  var depth = 0.0;
  for (var i = 0u; i < count; i++) {
    let s = (f32(i) + 0.5) * step;
    let radial = r + s * mu;
    let tangent2 = s * s * max((1.0 - mu) * (1.0 + mu), 0.0);
    let sampleRadius = sqrt(max(radial * radial + tangent2, 0.0));
    let altitude = (h * (2.0 * R + h) + s * (2.0 * b + s)) / (sampleRadius + R);
    depth += exp(-max(altitude, 0.0) / model.params.z) * step;
  }
  return depth;
}

@compute @workgroup_size(8, 8)
fn opticalDepthProduce(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(odOutput);
  if (any(id.xy >= dims)) { return; }
  let uv = vec2f(id.xy) / vec2f(dims - vec2u(1u));
  let h = odModel.params.y * uv.y * uv.y;
  let horizon = odHorizon(odModel, h);
  let mu = horizon + (1.0 - horizon) * uv.x * uv.x;
  let depth = odExteriorIntegral(odModel, h, mu);
  textureStore(odOutput, vec2i(id.xy), vec4f(depth, 0.0, 0.0, 0.0));
}
